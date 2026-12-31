// The two approaching vehicles travel 20 m apart at 5.2 m/s. Drive the
// camera and lens from simulation seconds so pause and replay are exact.
const spacing=20, period=spacing/5.2, approach=1.8
const phase=time=>time-period*Math.floor(time/period)

export function rack_focus(from,to,start,end,t){
  if(start===end)return t<start?from:to
  const u=Math.max(0,Math.min(1,(t-start)/(end-start)))
  return from+(to-from)*u*u*(3-2*u)
}

export function dolly(time){
  const t=phase(time)
  return t<approach ? rack_focus(0,1.35,0,approach,t)
                    : rack_focus(1.35,0,approach,period,t)
}

// Supply the nearest approaching car's positive camera-space depth in
// metres. Resolve the 20 m jump at the lens before interpolating focus.
// Pull in inverse metres so the circle of confusion changes smoothly.
export function focusDistance(mode,time,manual,carDepth,puddleDepth,nextDepth){
  if(mode==='off')return Infinity
  if(mode==='manual')return Math.max(.1,manual)
  const t=phase(time)
  const outgoing=carDepth>12 ? carDepth-spacing : carDepth
  const near=1/Math.max(1,outgoing)
  const next=1/Math.max(1,nextDepth??(outgoing+spacing))
  if(mode==='rack'){
    const puddle=1/Math.max(.1,puddleDepth)
    const focus=rack_focus(near,puddle,.48*approach,.86*approach,t)
    return 1/rack_focus(focus,next,2.55,period,t)
  }
  return 1/rack_focus(near,next,1.55,2.85,t)
}
