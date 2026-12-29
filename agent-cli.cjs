#!/usr/bin/env node
'use strict';
// Standalone, local Agent CLI. Node.js 22.13+.

const usage = "实验室 GPU 监控\nnode agent-cli.cjs status | hosts | check IPv4 [ALIAS]\n默认连接本机 8765，LAB_GPU_PORT 可覆盖。status 查询后端，hosts 显示已配置别名。check 对已授权的实验室主机执行现有只读监测，不会配置 SSH。";
function invalid() {
  process.exitCode = 2;
  throw Error(usage);
}
async function main(argv) {
  const [cmd, arg, other] = argv;
  if (!cmd || cmd === '--help' || cmd === 'help') return console.log(usage);
  const port=process.env.LAB_GPU_PORT || '8765';
  if (!/^\d{1,5}$/.test(port)) throw Error('LAB_GPU_PORT 无效');
  if (cmd==='check') {
    if (![2,3].includes(argv.length) || !require('node:net').isIPv4(arg)) invalid();
  } else if (!['status','hosts'].includes(cmd) || argv.length!==1) invalid();
  const origin = 'http://127.0.0.1:'+port;
  const options = {redirect:'error',signal:AbortSignal.timeout(30000)};
  if (cmd==='check') Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},
    body:JSON.stringify({ip:arg,alias:other||''})});
  const res = await fetch(origin+(cmd==='check'?'/api/check':'/api/hosts'),options);
  const result = await res.json();
  if(!res.ok) throw Error(result.error||'HTTP '+res.status);
  if(cmd==='check') {
    if(result.gpu?.status!=='ok')process.exitCode=1;
    return result;
  }
  if(!result.aliases) throw Error('无法识别本机监控服务');
  return cmd==='status'?{online:true,hosts:Object.keys(result.aliases).length}:result.aliases;
}
main(process.argv.slice(2)).then(data=>{
  if (data !== undefined) console.log(JSON.stringify(data));
}).catch(error=>{
  process.exitCode ||= 1;
  console.error(JSON.stringify({error:error.cause?.code || error.message}));
});
