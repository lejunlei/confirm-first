const T = "0x1c411e9a96e071241c2f21f7726b17ae89e3cab4c78be50e062b03a9fffbbad1";
const ADDRS = ["0x88a43bbdf9d098eec7bceda4e2494615dfd9bb9c","0xcdac0d6c6c59727a65f871236188350531885c43","0xab067c01c7f5734da168c699ae9d23a4512c9fdb"];
const from = 62114252, to = 62116251;
async function q(address, from, to) {
  const r = await fetch("https://base-rpc.publicnode.com", {method:"POST",headers:{"content-type":"application/json"},
    body: JSON.stringify({jsonrpc:"2.0",id:1,method:"eth_getLogs",params:[{address, topics:[T], fromBlock:"0x"+from.toString(16), toBlock:"0x"+to.toString(16)}]})});
  const j = await r.json();
  return j.error ? "ERR "+j.error.message : (j.result?.length ?? "?");
}
console.log("array 3 addr :", await q(ADDRS, from, to));
for (const a of ADDRS) console.log(a.slice(0,10), ":", await q(a, from, to));
