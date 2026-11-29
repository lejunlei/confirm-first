import { keccak256, toBytes } from "viem";
const sigs = ["Sync(uint256,uint256)","Sync(uint256,uint256,uint256)","Swap(address,address,uint256,uint256,uint256,uint256)","Fees(uint256,uint256)","Swap(address,uint256,uint256,uint256,uint256,address)","Swap(address,address,int256,int256,uint160,uint128,int24)"];
for (const s of sigs) console.log(keccak256(toBytes(s)), s);
