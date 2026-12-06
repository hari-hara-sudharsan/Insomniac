// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {Test, Vm, console2} from "forge-std/Test.sol";
import {IReactive} from "reactive-lib-omni/interfaces/IReactive.sol";
import {IPayable} from "reactive-lib-omni/interfaces/IPayable.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {StateLibrary} from "@uniswap/v4-core/src/libraries/StateLibrary.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {IERC20} from "forge-std/interfaces/IERC20.sol";

import {InsomniacExecutor} from "../src/InsomniacExecutor.sol";
import {InsomniacReactive} from "../src/InsomniacReactive.sol";
import {RuleType, RuleStatus, NO_UPPER} from "../src/libraries/RuleTypes.sol";
import {MockSystemContract} from "./mocks/MockSystemContract.sol";

/// @notice The 10 Oct 2025 crash, on a fork of BASE MAINNET, with Insomniac's real contracts.
///
/// For each case: fork Base right before the real swap that crossed the stop; deploy InsomniacReactive and
/// InsomniacExecutor; arm a stop on the real Uniswap v4 ETH/USDC 0.05% pool (native ETH, the pool's real key)
/// while the price is still above the line; roll to the end of the block where the REAL crossing swap happened and
/// hand its real Swap log to react(), which decides and requests the callback; then roll the fork to the end of the
/// block the callback would land in (every real transaction in between applied by the chain itself) and
/// deliver the callback through Base's real Reactive Callback Proxy address. The executor re-checks the price
/// and sells through the real PoolManager. A twin who held the same ETH is valued at the crash low.
///
/// Addresses: PoolManager / PositionManager from developers.uniswap.org v4 deployments (Base 8453), confirmed on
/// chain (PositionManager.name() = "Uniswap v4 Positions NFT", poolManager() = the PoolManager below); Callback
/// Proxy from dev.reactive.network/origins-and-destinations; USDC symbol()/decimals() read on chain.
///
/// Run: BASE_ARCHIVE_RPC=<archive rpc> forge test --match-contract InsomniacBaseCrashFork -vv
/// (defaults to Tenderly's public Base gateway, which serves historical state).
contract InsomniacBaseCrashForkTest is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    IPoolManager constant PM = IPoolManager(0x498581fF718922c3f8e6A244956aF099B2652b2b);
    IPositionManager constant POSM = IPositionManager(0x7C5f5A4bBd8fD63184577525326123B519429bDc);
    address constant CALLBACK_PROXY = 0xCc780DdE33f56f55dE778D42c930959374a4a068;
    address constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address constant WETH = 0x4200000000000000000000000000000000000006;
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 constant BASE = 8453;
    uint256 constant PROXY_OVERHEAD = 180_000; // gas the proxy keeps from a callback's limit (measured, see InsomniacFork)

    // The pool every replay number comes from: native ETH / USDC, 0.05%, tick spacing 10, no hook.
    bytes32 constant POOL_ID = 0x96d4b53a38337a5733179751781178a2613306063c511b78cd02684739288c0a;
    // The window's first swap was at tick -193358 ($4,008.70). Stops at -3% and -5% (1 tick ≈ 1 bp).
    int24 constant STOP_3 = -193658;
    int24 constant STOP_5 = -193858;
    // Real swaps that crossed each line (results/crash-replay.md).
    bytes32 constant CROSS_3 = 0x488c15621ffb94c8b5ff1988ac22379347612696143253cae41ad463efb3dbad; // block 36670219
    bytes32 constant CROSS_5 = 0x4cb5875ec8a2b3d13792d65a04e15666bd5d71372f7057947148bed591b2099f; // block 36670716
    // Position sizes the replay used: $10k / $100k of ETH at the window's opening price.
    uint256 constant ETH_10K = 2494575174637723648;
    uint256 constant ETH_100K = 24945751746377236480;

    PoolKey key;
    InsomniacReactive reactive;
    InsomniacExecutor executor;
    address alice = makeAddr("alice"); // guarded by Insomniac

    function setUp() public {
        key = PoolKey(Currency.wrap(address(0)), Currency.wrap(USDC), 500, 10, IHooks(address(0)));
        assertEq(PoolId.unwrap(key.toId()), POOL_ID, "pool key reproduces the real pool id");
    }

    /// @dev Fork right before `crossTx`, deploy, arm, replay the crossing swap; returns the callback payload.
    // The real Swap logs of the two crossing transactions (pool 0x96d4…, from analysis/data/base-v4, re-checked
    // on chain by verify.mjs): amount0, amount1, sqrtPriceX96, liquidity, tick, fee.
    bytes constant LOG_3 = hex"fffffffffffffffffffffffffffffffffffffffffffffffff79a88e550e3ab65000000000000000000000000000000000000000000000000000000008c3a189200000000000000000000000000000000000000000004165311b885086c8ea84600000000000000000000000000000000000000000000000002287976c40bae0bfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffd0b8400000000000000000000000000000000000000000000000000000000000001f4";
    bytes constant LOG_5 = hex"fffffffffffffffffffffffffffffffffffffffffffffffff57a0be77d41c63900000000000000000000000000000000000000000000000000000000ac416968000000000000000000000000000000000000000000040bd83adbaca3392d5fae0000000000000000000000000000000000000000000000000227b5e97da0d52dfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffd0abb00000000000000000000000000000000000000000000000000000000000001f4";

    /// @dev Arm at the end of the block BEFORE the crossing (price still above the line), roll the fork to the end
    ///      of the crossing block (the chain's own state, every real transaction applied), and hand react() the
    ///      real Swap log of the crossing transaction, exactly what Reactive delivers. Returns the callback.
    function _armAndCross(bytes32 crossTx, uint256 crossBlock, bytes memory swapLog, int24 stopTick, uint256 ethAmount)
        internal
        returns (bytes memory payload, uint64 gasLimit)
    {
        vm.createSelectFork(vm.envOr("BASE_ARCHIVE_RPC", string("https://base.gateway.tenderly.co")), crossBlock - 1);
        assertEq(block.chainid, BASE);

        vm.etch(SYSTEM, address(new MockSystemContract()).code);
        MockSystemContract sys = MockSystemContract(payable(SYSTEM));
        uint256 n0 = sys.callbackCount(); // the mock persists across forks inside one test
        reactive = new InsomniacReactive();
        executor = new InsomniacExecutor(IPayable(payable(CALLBACK_PROXY)), address(reactive), PM, POSM);
        reactive.addChain(BASE, address(PM), address(executor));
        vm.makePersistent(SYSTEM, address(reactive), address(executor));

        (, int24 tickBefore,,) = PM.getSlot0(key.toId());
        assertGt(tickBefore, stopTick, "price still above the stop when it is armed");

        // Alice arms a stop: sell her ETH for USDC if the tick falls to the line. Native ETH as msg.value.
        vm.deal(alice, ethAmount);
        vm.recordLogs();
        vm.prank(alice);
        uint256 id = executor.createRule{value: ethAmount}(key, RuleType.STOP_LOSS, true, stopTick, NO_UPPER, uint128(ethAmount), 300);
        _deliver(_recorded(), uint256(keccak256("tx:createRule")));
        assertEq(reactive.rulesOf(BASE, POOL_ID).length, 1, "mirrored on Reactive");
        assertEq(id, 1);

        // The crossing block happens on the real chain; Reactive delivers its real Swap log.
        vm.rollFork(crossBlock);
        (,,,, int24 logTick,) = abi.decode(swapLog, (int128, int128, uint160, uint128, int24, uint24));
        assertLe(logTick, stopTick, "the real swap crossed the stop");
        IReactive.LogRecord memory r;
        r.chainId = BASE;
        r.contractAddress = address(PM);
        r.opCode = 3;
        r.topic0 = reactive.SWAP_TOPIC0();
        r.topic1 = uint256(POOL_ID);
        r.data = swapLog;
        r.txHash = uint256(crossTx);
        r.blockNumber = crossBlock;
        vm.prank(SYSTEM);
        reactive.react(r);

        assertEq(sys.callbackCount(), n0 + 1, "Reactive requested exactly one callback");
        MockSystemContract.CallbackReq memory cb = sys.callbackAt(n0);
        assertEq(cb.recipient, address(executor));
        assertEq(cb.chainId, BASE);
        payload = cb.payload;
        gasLimit = cb.gasLimit;
    }

    /// @dev Roll to the end of `landBlock` and deliver the callback as Base's Callback Proxy. Returns USDC received.
    function _land(bytes memory payload, uint64 gasLimit, uint256 landBlock, uint256 ethAmount) internal returns (uint256 usdcOut) {
        vm.rollFork(landBlock); // state after every real transaction up to the end of that block
        // WETH's storage is not carried across the roll, so restore the executor's escrow (alice's deposit).
        deal(WETH, address(executor), ethAmount);
        address injected = address(reactive);
        assembly {
            mstore(add(payload, 36), injected) // Reactive overwrites the first argument with the RVM id
        }
        uint256 before = IERC20(USDC).balanceOf(alice);
        vm.prank(CALLBACK_PROXY);
        (bool ok,) = address(executor).call{gas: gasLimit - PROXY_OVERHEAD}(payload);
        assertTrue(ok, "callback ok");
        usdcOut = IERC20(USDC).balanceOf(alice) - before;
    }

    function _status() internal view returns (RuleStatus) {
        return executor.getRule(1).status;
    }

    // ── The cases ───────────────────────────────────────────────────────────

    /// @notice $100k of ETH, stop at -3%, Insomniac's fill in the next block (36670220).
    ///         Replay model (Quoter): $95,896.02. Held, the same ETH was worth $86,215.93 at the crash low.
    function test_crash_stop3pct_100k_filledNextBlock() public {
        (bytes memory p, uint64 g) = _armAndCross(CROSS_3, 36670219, LOG_3, STOP_3, ETH_100K);
        uint256 out = _land(p, g, 36670220, ETH_100K);
        assertEq(uint8(_status()), uint8(RuleStatus.EXECUTED));
        console2.log("-3% stop, $100k, filled in block 36670220: USDC received (6dp)", out);
        assertApproxEqRel(out, 95_896.02e6, 0.005e18, "within 0.5% of the Quoter replay");
        assertGt(out, 86_215e6 + 9_000e6, "kept more than $9,000 vs holding to the low");
    }

    /// @notice $10k of ETH, stop at -5%: the same stop filled one block after the crossing (Insomniac) vs three
    ///         blocks after (legacy-Reactive timing). Replay model: $9,477.16 vs $9,248.68.
    function test_crash_stop5pct_10k_oneBlockVsThree() public {
        (bytes memory p, uint64 g) = _armAndCross(CROSS_5, 36670716, LOG_5, STOP_5, ETH_10K);
        uint256 fast = _land(p, g, 36670717, ETH_10K);
        assertEq(uint8(_status()), uint8(RuleStatus.EXECUTED));

        (p, g) = _armAndCross(CROSS_5, 36670716, LOG_5, STOP_5, ETH_10K);
        uint256 slow = _land(p, g, 36670719, ETH_10K);
        assertEq(uint8(_status()), uint8(RuleStatus.EXECUTED));

        console2.log("-5% stop, $10k, +1 block: USDC (6dp)", fast);
        console2.log("-5% stop, $10k, +3 blocks: USDC (6dp)", slow);
        assertApproxEqRel(fast, 9_477.16e6, 0.005e18, "+1 block within 0.5% of the replay");
        assertApproxEqRel(slow, 9_248.68e6, 0.005e18, "+3 blocks within 0.5% of the replay");
        assertGt(fast, slow + 150e6, "two blocks of waiting cost more than $150 on $10k");
    }

    /// @notice $100k of ETH, stop at -5%, next block: the pool is too thin, so the executor REFUSES the sale
    ///         (slippage cap 3%) and keeps the deposit, instead of dumping into an empty pool.
    function test_crash_stop5pct_100k_refusedNotDumped() public {
        (bytes memory p, uint64 g) = _armAndCross(CROSS_5, 36670716, LOG_5, STOP_5, ETH_100K);
        uint256 out = _land(p, g, 36670717, ETH_100K);
        assertEq(out, 0, "nothing sold");
        assertEq(uint8(_status()), uint8(RuleStatus.ACTIVE), "rule kept, deposit kept, retried later");
        assertEq(IERC20(WETH).balanceOf(address(executor)), ETH_100K, "deposit intact (as WETH)");
    }

    // ── Plumbing ────────────────────────────────────────────────────────────

    function _recorded() internal returns (Vm.Log[] memory) {
        return vm.getRecordedLogs();
    }

    /// @dev Deliver the logs Reactive would: our executor's events and the pool's Swap events.
    function _deliver(Vm.Log[] memory logs, uint256 txHash) internal {
        for (uint256 i; i < logs.length; ++i) {
            bool fromPool = logs[i].emitter == address(PM) && logs[i].topics.length > 1
                && logs[i].topics[0] == bytes32(reactive.SWAP_TOPIC0()) && logs[i].topics[1] == POOL_ID;
            if (!fromPool && logs[i].emitter != address(executor)) continue;
            IReactive.LogRecord memory r;
            r.chainId = BASE;
            r.contractAddress = logs[i].emitter;
            r.opCode = logs[i].topics.length;
            if (logs[i].topics.length > 0) r.topic0 = uint256(logs[i].topics[0]);
            if (logs[i].topics.length > 1) r.topic1 = uint256(logs[i].topics[1]);
            if (logs[i].topics.length > 2) r.topic2 = uint256(logs[i].topics[2]);
            if (logs[i].topics.length > 3) r.topic3 = uint256(logs[i].topics[3]);
            r.data = logs[i].data;
            r.txHash = txHash;
            r.blockNumber = block.number;
            vm.prank(SYSTEM);
            reactive.react(r);
        }
    }
}
