// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import {console2} from "forge-std/Script.sol";
import {DemoBase} from "./DemoBase.s.sol";
import {InsomniacRegistry} from "../src/InsomniacRegistry.sol";

/// @notice Deploy this chain's shard registry and register the executor from deploy-insomniac as shard 0.
///         More shards: deploy another reactive + executor pair, then call `addShard(executor, reactive)`.
/// Run: CHAIN=base ./tw.sh deploy-registry   (after deploy-insomniac)
contract DeployRegistry is DemoBase {
    function run() external {
        require(block.chainid == UNICHAIN_SEPOLIA || block.chainid == BASE_SEPOLIA, "run on Unichain or Base Sepolia");
        (uint256 pk,) = _deployer();
        address executor = _readAddress("insomniacExecutor");
        address reactive = _readAddressFrom(LASNA, "insomniacReactive");

        vm.startBroadcast(pk);
        InsomniacRegistry registry = new InsomniacRegistry();
        registry.addShard(executor, reactive);
        vm.stopBroadcast();

        console2.log("InsomniacRegistry:", address(registry));
        _save("insomniacRegistry", address(registry));
    }
}
