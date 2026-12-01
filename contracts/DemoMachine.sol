// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title DemoMachine —— 熔断开关的演示靶子
/// @notice 一个"任何人都能暂停"的下游设备，用来证明 Circuit breaker 真的能按下按钮。
///         生产环境里这个位置应该是只有授权者能调用的合约。
contract DemoMachine {
    bool public paused;
    uint256 public pauses;
    address public lastCaller;
    uint256 public lastBlock;

    event Paused(address by, uint256 at);

    function setPaused(bool paused_) external {
        paused = paused_;
        if (paused_) {
            pauses += 1;
            lastCaller = msg.sender;
            lastBlock = block.number;
            emit Paused(msg.sender, block.number);
        }
    }

    function resume() external {
        paused = false;
    }
}
