// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.29;

import { AbstractPayer } from "./lib/reactive/base/AbstractPayer.sol";
import { IPayable } from "./lib/reactive/interfaces/IPayable.sol";

/**
 * @title LoopRecorderLite
 * @notice 轻量版记录合约：不写 storage 数组（v1 每次 push 结构体要 683k gas，
 *         而回调代理只给目标约 174k），改成「累加一个计数器 + 发事件」，
 *         数据留在日志里照样可查（测量本来就是读日志）。
 *         签名与 v1 完全一致，Reactive 合约那边的 payload 不用改。
 */
contract LoopRecorderLite is AbstractPayer {
    address public immutable author;
    address public immutable callbackProxy;
    address public callbackSender;
    uint256 public count;

    event Sample(
        uint256 originBlock,
        uint256 originTx,
        uint256 reactiveTs,
        uint256 callbackTs,
        uint256 gapBps
    );
    event CallbackSenderSet(address indexed sender);

    constructor(IPayable callbackProxy_) AbstractPayer(callbackProxy_) {
        author = msg.sender;
        callbackProxy = address(callbackProxy_);
    }

    function setCallbackSender(address sender_) external {
        require(msg.sender == author, "not author");
        callbackSender = sender_;
        emit CallbackSenderSet(sender_);
    }

    /// @dev 与 v1 同签名：record(address,uint256,uint256,uint256,uint256)
    function record(address sender_, uint256 originBlock_, uint256 originTx_, uint256 reactiveTs_, uint256 gapBps_) external {
        require(sender_ == callbackSender, "not cb sender");
        count += 1;
        emit Sample(originBlock_, originTx_, reactiveTs_, block.timestamp, gapBps_);
    }
}
