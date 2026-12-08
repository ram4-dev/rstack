// Sends reconcile events. Today the only sink is a @vercel/board board, through its `vb` CLI.
import {execFileSync} from 'node:child_process';

// A board post per event. The event id is the post's idempotency key, so the board itself refuses a second copy:
// the reconciler keeps no record of what it sent. `mention` goes first, verbatim: `@[tailscale:user:you@example.com]`
// names you even before you open the board, and a post that mentions you notifies the board's page.
export function boardSink({url,channel='factory',profile='factory',mention='',cli='vb'},{dry=false}={}){
 return event=>{
  const text=[mention,event.text].filter(Boolean).join(' ');
  const args=['post',channel,text,'--as',profile,'--idempotency-key',event.id];
  if(dry){console.log('[dry]',cli,args.join(' '));return 'dry';}
  try{
   execFileSync(cli,args,{encoding:'utf8',timeout:30_000,stdio:['ignore','pipe','pipe'],env:{...process.env,BOARD_URL:url,BOARD_PROFILE:'',BOARD_TOKEN:''}});
   return 'sent';
  }catch(error){
   // The same id with other text (a limit that now names one more issue) was already sent.
   if(/duplicate_id/.test(`${error.stderr??''}${error.stdout??''}`))return 'already sent';
   throw new Error(`vb post failed: ${(error.stderr||error.message).trim()}`);
  }
 };
}

// The configured sinks, or none. A sink returns 'sent', 'already sent' or 'dry', or throws.
export function sinks(notify={},options){
 return notify.board?[boardSink(notify.board,options)]:[];
}
