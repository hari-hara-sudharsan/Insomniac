// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {TwoStepOwnable} from "./base/TwoStepOwnable.sol";

/// @notice The two executor reads the registry needs.
interface IShardExecutor {
    function MAX_ACTIVE_RULES_PER_POOL() external view returns (uint256);
    function activeRuleCount(bytes32 poolId) external view returns (uint256);
    function activeRulesOf(address owner) external view returns (uint256);
}

/// @title InsomniacRegistry
/// @notice Lists the Insomniac "shards" on one chain, so a pool can hold more than 25 guarded rules.
/// @dev Why shards: one reactive contract checks at most 25 rules per pool, so that every `react()` stays far
///      below Reactive's 900k gas cap. Raising the cap would make the hot path unbounded. Instead, each shard
///      is an independent executor + reactive pair with its own 25-rule budget per pool, and its own lREACT
///      and gas. Shards run in parallel: one swap reaches every shard that watches that pool, each in its own
///      reactive tx. N shards give 25·N rules per pool, with the same worst-case gas per reactive tx.
///      The registry holds no funds and takes no part in execution. It only answers "which shard has room?"
///      for the dashboard and scripts, and "which shards hold my rules?" for Panic Exit.
contract InsomniacRegistry is TwoStepOwnable {
    error ZeroAddress();
    error AlreadyAdded(address executor);
    error TooManyShards();
    error NoCapacity(bytes32 poolId);

    event ShardAdded(uint256 indexed index, address indexed executor, address reactive);

    /// @notice Bounds the loops below (views only, but the dashboard calls them).
    uint256 public constant MAX_SHARDS = 16;

    struct Shard {
        address executor; // InsomniacExecutor on this chain
        address reactive; // the InsomniacReactive on Lasna that guards it (for display and audits)
    }

    Shard[] internal _shards;
    mapping(address executor => bool) public isShard;

    /// @notice Register an executor whose reactive contract is already deployed, wired with addChain and funded.
    function addShard(address executor, address reactive) external onlyOwner {
        if (executor == address(0) || reactive == address(0)) revert ZeroAddress();
        if (isShard[executor]) revert AlreadyAdded(executor);
        if (_shards.length >= MAX_SHARDS) revert TooManyShards();
        isShard[executor] = true;
        _shards.push(Shard(executor, reactive));
        emit ShardAdded(_shards.length - 1, executor, reactive);
    }

    /// @notice The first shard with room for one more rule on `poolId`. Reverts when every shard is full.
    function pick(bytes32 poolId) external view returns (address executor) {
        uint256 n = _shards.length;
        for (uint256 i; i < n; ++i) {
            IShardExecutor e = IShardExecutor(_shards[i].executor);
            if (e.activeRuleCount(poolId) < e.MAX_ACTIVE_RULES_PER_POOL()) return address(e);
        }
        revert NoCapacity(poolId);
    }

    /// @notice How many more rules `poolId` can take across all shards, and how many it holds now.
    function capacity(bytes32 poolId) external view returns (uint256 free, uint256 used) {
        uint256 n = _shards.length;
        for (uint256 i; i < n; ++i) {
            IShardExecutor e = IShardExecutor(_shards[i].executor);
            uint256 max = e.MAX_ACTIVE_RULES_PER_POOL();
            uint256 active = e.activeRuleCount(poolId);
            used += active;
            if (active < max) free += max - active;
        }
    }

    /// @notice The shards where `owner` has active rules: Panic Exit calls `panic()` on each of these.
    function shardsOf(address owner) external view returns (address[] memory out) {
        uint256 n = _shards.length;
        address[] memory tmp = new address[](n);
        uint256 k;
        for (uint256 i; i < n; ++i) {
            if (IShardExecutor(_shards[i].executor).activeRulesOf(owner) > 0) tmp[k++] = _shards[i].executor;
        }
        out = new address[](k);
        for (uint256 i; i < k; ++i) {
            out[i] = tmp[i];
        }
    }

    function shards() external view returns (Shard[] memory) {
        return _shards;
    }

    function shardCount() external view returns (uint256) {
        return _shards.length;
    }
}
