// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {console2} from "forge-std/Script.sol";
import {DemoBase} from "./DemoBase.s.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {IPositionManager} from "@uniswap/v4-periphery/src/interfaces/IPositionManager.sol";
import {Actions} from "@uniswap/v4-periphery/src/libraries/Actions.sol";

/// @notice Burn one of our v4 positions (all liquidity + fees back to the deployer). Used after the live cron
///         proof, which adds deep liquidity temporarily, so the demo pool (and the judge tryout) behave as before.
/// Run: LP_TOKEN_ID=<id> CHAIN=base ./tw.sh remove-liquidity
contract RemoveLiquidity is DemoBase {
    function run() external {
        (uint256 pk, address me) = _deployer();
        uint256 tokenId = vm.envUint("LP_TOKEN_ID");
        PoolKey memory key = _poolKey();
        bytes memory actions = abi.encodePacked(uint8(Actions.BURN_POSITION), uint8(Actions.TAKE_PAIR));
        bytes[] memory params = new bytes[](2);
        params[0] = abi.encode(tokenId, uint128(0), uint128(0), bytes(""));
        params[1] = abi.encode(key.currency0, key.currency1, me);
        vm.startBroadcast(pk);
        IPositionManager(_addrs().positionManager).modifyLiquidities(abi.encode(actions, params), block.timestamp + 600);
        vm.stopBroadcast();
        console2.log("burned position:", tokenId);
    }
}
