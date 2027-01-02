// One in-flight measurement. No readbacks, waits or timer allocation per frame.
const grades=['high','medium','low','lowest']
export class Quality {
  constructor(P,mode){
    this.P=P
    this.mode=mode
    this.index=0
    this.fixed=new URLSearchParams(location.search).has('aa')
    this.gl=P.R.getContext()
    this.msaa=P.hdr.samples
    this.frame=3
    this.hold=0
    this.rise=0
    this.errors=0
    this.clear()
  }
  clear(){
    this.hot=this.cool=this.last=this.at=0
    this.sent=0
  }
  choose(now,index){
    if(index<this.index)this.rise=now
    this.hold=now+(index>this.index&&this.rise&&now-this.rise<2000?15000:4400)
    this.index=index
    this.clear()
  }
  observe(ms,now){
    const gap=now-this.at
    this.at=now
    if(!(ms>0)||ms>800||gap>950){this.hot=this.cool=0;return}
    // Count elapsed time, capping the influence of one delayed callback.
    // A rapid reversal after promoting a grade earns a longer hold.
    const down=this.ext?13.4:21
    const up=this.ext?(this.index===1?5.8:8.3):17.6
    const span=Math.min(100,gap)
    this.hot=Math.max(0,this.hot+(ms>down?span:-2*span))
    this.cool=Math.max(0,this.cool+(ms<up?span:-4*span))
    if(this.index<3&&this.hot>420)this.choose(now,this.index+1)
    else if(this.index&&this.cool>2900&&now>this.hold)this.choose(now,this.index-1)
  }
  fallback(){
    this.gl.deleteQuery(this.timer)
    this.ext=this.timer=null
    this.clear()
  }
  measure(now){
    const {gl,ext,timer}=this
    if(this.pending){
      if(!gl.getQueryParameter(timer,gl.QUERY_RESULT_AVAILABLE)){
        if(now-this.pending>1600)this.fallback()
        return
      }
      this.pending=0
      this.frame=0
      const ms=gl.getParameter(ext.GPU_DISJOINT_EXT)?0:gl.getQueryParameter(timer,gl.QUERY_RESULT)*1e-6
      if(!(ms>0)){
        this.clear()
        if(++this.errors>=12)this.fallback()
        return
      }
      this.errors=0
      if(this.sent&&now-this.sent<950)this.observe(ms,now)
    }
    this.frame=0
    if(gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY))return
    gl.beginQuery(ext.TIME_ELAPSED_EXT,timer)
    this.sent=this.pending=now
    this.busy=true
  }
  start(st,mode,dt,snap){
    if(this.mode!==mode){
      this.clear()
      this.index=this.hold=this.rise=0
      this.mode=mode
    }
    if(mode==='auto'){
      if(snap||!dt||document.hidden||st.mode==='pause'||st.mode==='end')this.clear()
      else{
        const now=performance.now()
        if(this.ext===undefined){
          this.ext=this.gl.getExtension('EXT_disjoint_timer_query_webgl2')
          if(this.ext&&!(this.timer=this.gl.createQuery()))this.ext=null
        }
        if(this.ext){
          // If a result missed the four-frame sample slot, retry on the
          // next callback. The outstanding timer remains the only one.
          if(++this.frame>=4)this.measure(now)
        }else{
          const interval=now-this.last
          if(this.last&&interval<500&&this.cpu<Math.min(12,interval*.72))this.observe(interval,now)
          this.last=now
        }
      }
    }
    st.auto=mode==='auto'
    st.q=st.auto?grades[this.index]:mode
    if(this.fixed)return
    const {R,hdr}=this.P
    const aa=st.q==='high'||mode==='medium'
    const wanted=aa?4:0
    const props=R.properties.get(hdr)
    if(!props.__webglFramebuffer){
      // A resize discards both attachments. Recreate the full pair even
      // if the reduced profile happened to be selected before the resize.
      if(aa)this.msaa=4
      hdr.samples=this.msaa
      return
    }
    if(hdr.samples===wanted)return
    // Three r187 creates both depth buffers on split MSAA implementations.
    // Toggle the attachment, retaining the resolved texture and its dimensions.
    if(props.__webglMultisampledFramebuffer&&props.__webglDepthbuffer){
      hdr.samples=wanted
    }else if(mode!=='auto'||(aa&&!this.msaa)){
      // A deliberate settings change from a cold Low installation or on
      // hardware with a single framebuffer can require new storage.
      this.msaa=hdr.samples=wanted
      hdr.dispose()
    }
  }
  stop(start){
    if(this.busy){
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT)
      this.gl.flush()
      this.busy=false
    }else if(this.ext===null&&start)this.cpu=performance.now()-start
  }
}
