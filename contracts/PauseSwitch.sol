// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractPayer } from "./lib/reactive/base/AbstractPayer.sol";
import { IPayable } from "./lib/reactive/interfaces/IPayable.sol";

/// @title PauseSwitch —— 策略示例③：确认后按下"熔断按钮"
/// @notice 不交易、不动钱：信号确认后调用下游合约的 setPaused(true)（或任意无参/单参开关），
///         用来演示"同一个护栏也可以驱动风控动作，而不是只有交易"。
contract PauseSwitch is AbstractPayer {
    address public immutable author;
    address public callbackSender;

    /// @notice 被熔断的下游合约
    address public target;
    /// @notice 熔断一次后是否自动解除武装（防止重复调用）
    bool public armed = true;
    bool public paused;

    uint256 public trips;
    uint256 public skipped;
    uint256 public lastTripBlock;
    bytes32 public lastResult;

    event Tripped(address target, bool ok, uint256 originBlock, uint256 gapBps);
    event Skipped(bytes32 reason, uint256 originBlock, uint256 gapBps);
    event Configured(address target, bool armed, bool paused);

    modifier onlyAuthor() {
        require(msg.sender == author, "not author");
        _;
    }

    constructor(IPayable callbackProxy_, address target_) AbstractPayer(callbackProxy_) {
        author = msg.sender;
        target = target_;
    }

    function setCallbackSender(address s_) external onlyAuthor {
        callbackSender = s_;
    }

    function setConfig(address target_, bool armed_, bool paused_) external onlyAuthor {
        require(target_ != address(0), "target 0");
        target = target_;
        armed = armed_;
        paused = paused_;
        emit Configured(target_, armed_, paused_);
    }

    /// @notice 与护栏 payload 同签名
    function record(address sender_, uint256 originBlock_, uint256, uint256, uint256 gapBps_) external {
        require(sender_ == callbackSender, "not cb sender");
        if (paused) {
            skipped += 1;
            emit Skipped("paused", originBlock_, gapBps_);
            return;
        }
        if (!armed) {
            skipped += 1;
            emit Skipped("disarmed", originBlock_, gapBps_);
            return;
        }
        (bool ok, bytes memory ret) = target.call(abi.encodeWithSignature("setPaused(bool)", true));
        lastResult = ok ? bytes32("ok") : (ret.length >= 32 ? bytes32(ret) : bytes32("call failed"));
        if (!ok) {
            skipped += 1;
            emit Skipped("targetFailed", originBlock_, gapBps_);
            return;
        }
        trips += 1;
        lastTripBlock = block.number;
        armed = false; // 一次性：再触发需要作者重新武装
        emit Tripped(target, ok, originBlock_, gapBps_);
    }

    /// @notice 重新武装（作者手动）
    function rearm(bool armed_) external onlyAuthor {
        armed = armed_;
        emit Configured(target, armed_, paused);
    }

    function setPaused(bool paused_) external onlyAuthor {
        paused = paused_;
        emit Configured(target, armed, paused_);
    }
}
