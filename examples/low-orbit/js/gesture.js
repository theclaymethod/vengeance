// The flight card can accept a start before the rest of the modules load.
// Unlock only the silent context while user activation is still available.
// Do not retain or replay the pointer event when launch is deferred.
import {automated} from './input.js'
let ctx
export function soundContext(){return ctx}
function enable(e){
  if(!e.isTrusted||automated||navigator.webdriver||document.hidden)return
  if(e.type==='keydown'&&(e.repeat||e.ctrlKey||e.metaKey||e.altKey))return
  if(e.type==='pointerdown'&&e.pointerType!=='mouse')return
  if(e.type==='pointerup'&&e.pointerType==='mouse')return
  if(navigator.userActivation&&!navigator.userActivation.isActive)return
  try{
    if(!ctx||ctx.state==='closed')ctx=new AudioContext({latencyHint:'interactive'})
    if(ctx.state!=='running')ctx.resume().catch(()=>{})
  }catch{}
}
if(!automated){
  for(const type of ['pointerdown','pointerup','keydown'])addEventListener(type,enable,{capture:true,passive:true})
}
