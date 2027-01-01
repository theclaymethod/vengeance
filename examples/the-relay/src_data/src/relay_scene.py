"""THE RELAY / editable camera and set project, built in Blender 5.2."""
import sys,math,json,collections
from pathlib import Path
BASE=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(BASE/'src'))
import bpy
import numpy as np
from mathutils import Matrix,Vector
import assemble as a
from assemble import col,put,ks,move,switches,reduced,report
from functools import lru_cache

def install():
    z=a.data=a.geometry.layout()
    a.SHOTS=a.HEROES=z['shots']
    a.PICKUPS=[]
    a.all_keys=[k for s in a.SHOTS for k in s['keys']]
    a.first=1
    a.last=len(a.all_keys)
    assert a.last==2520 and len(a.SHOTS)==37
    a.OUT=BASE/'build/THE-RELAY-Stage.blend'
    a.OUT.parent.mkdir(exist_ok=True)
    if a.OUT.exists():
        raise FileExistsError('Move the previous stage before rebuilding: '+str(a.OUT))
    a.setup()
    s=a.S
    s.name='THE RELAY     /     星际接力'
    s['Production']='THE RELAY    ·    V3    ·    independent CGI short    ·    105 seconds'
    s['Story']='A tower catches two ships. Beyond Earth, a door waits for its first visitor.'
    s['Coordinates']='Z up · metres · 36 mm gate · Earth / transit / Mars are separate, switched sets'
    s['Layout_only']='Editable camera and scene project. The Metal renderer supplies the finished optics and atmospheres. Open THE-RELAY-Edit.blend for picture and sound.'
    s['Guide']='Text Editor → 00 START HERE    /    see also 01 CUT and 02 SOURCES'
    s['Authorship']='Independent work of fiction. Mission dates and outcomes are imagined.'
    s.render.filepath='//stills/relay-'
    return s

def cameras():
    cams=a.cameras()
    for shot in a.SHOTS:
        o=cams[shot['id']]
        o['Shutter angle']=shot['shutter'];o['Ray samples']=shot['n']
        l=o.data
        l.clip_start=.003
        l.display_size=min(.58,shot['keys'][0]['focus']*.16)
        for prop,key in [('lens','focal'),('dof.aperture_fstop','stop'),('dof.aperture_ratio','anam')]:
            for f,v in reduced([(k['f'],k[key]) for k in shot['keys']]):
                if prop=='lens':l.lens=v
                else:setattr(l.dof,prop.split('.')[1],v)
                ks(l,prop,f)
        l.dof.use_dof=shot['slug']!='END'
        o['Focal range in mm']='%.2f – %.2f'%(min(k['focal'] for k in shot['keys']),max(k['focal'] for k in shot['keys']))
    return cams

def library(mats):
    fixed=col('02    /    KESTREL     ·     surface',color=2)
    sets=col('03    /    CAMERA STAGE     ·     animated rigs',color=3)
    deck={name:col(name,sets,color=i) for i,name in enumerate([
        'A    Starbase','B    Flight hardware','C    Kestrel equipment','D    R-04','E    Crew','F    Particles'],1)}
    def which(label):
        first=label.split(' ')[0]
        if first in ('Ember','Flurry','Crumb','Dust'):return 5
        if first in ('Carrier','Tower','Lug','Chop','Rail','Gantry','Tank'):return 0
        if first in ('C01','C02','Tanker','Shoe','Port'):return 1
        if first in ('R-04','Axle','Nav'):return 3
        if first in ('Pioneer','Helmet','Left','Home','Trail'):return 4
        return 2
    @lru_cache(None)
    def mesh(rel):
        src=a.KITS/rel
        m=a.piece(src,mats)
        m['Binary part']=rel
        return m
    for kit in [*a.data['static'],'geology']:
        c=col(kit.upper(),fixed)
        for p in sorted(a.KITS/part_id for part_id in a.geometry.PARTS if part_id.startswith(kit+'/')):
            piece=mesh(p.relative_to(a.KITS).as_posix())
            o=put(p.stem,piece,c);o['Surface set']=kit
            switches(o,lambda k:k['thrust']>=0.)
        report('Fixed',kit,len(c.objects))
    groups=list(deck.values());bodies={}
    frames=collections.defaultdict(list)
    variants=collections.defaultdict(set)
    for k in a.all_keys:
        for label,(p,Q,kits,tag) in k['rigs'].items():
            frames[label].append((k['f'],(p,Q)))
            variants[label].add(tag)
    for label,samples in frames.items():
        grp=groups[which(label)]
        c=col(label,grp) if which(label)!=5 else grp
        root=put('•   '+label,None,c);root['Rig']=label
        root.empty_display_type='PLAIN_AXES';root.empty_display_size=.17
        move(root,samples);bodies[label]=root
        switches(root,lambda k:label in k['rigs'])
        files=collections.defaultdict(set)
        for tag in sorted(variants[label]):
            for part in a.data['pieces'][tag]:files[part].add(tag)
        for rel,tags in files.items():
            obj=put(label+'   /   '+Path(rel).stem,mesh(rel),c)
            obj.parent=root;obj['Rig']=label
            obj['Part ID']=rel
            switches(obj,lambda k:label in k['rigs'] and k['rigs'][label][3] in tags)
        if which(label)!=5:report('Moving',label,len(files))
    report(len(frames),'rigs',mesh.cache_info())
    return bodies

def emissive(name,rgb,power):
    m,nt,bs=a.matbase(name)
    nt.nodes.remove(bs)
    em=a.vecnode(nt,'ShaderNodeEmission','Radiance',-85,0)
    em.inputs['Strength'].default_value=power
    em.inputs[0].default_value=(*rgb,1.)
    a.conn(nt,em,0,nt.nodes.get('Material Output'),'Surface')
    m.diffuse_color=(*rgb,1.)
    return m,em.inputs['Strength']

def instrument(root):
    # Digit lamps on the coaming, in vehicle coordinates. Same bit order
    # and distance curve as readRoute() in navigation.metal.
    c=col('04    /    NAV     ·     234 m to the hatch',color=5)
    uv=Vector((-1.,0.,0.));vv=Vector((0.,-.227,1.)).normalized()
    datum=Vector((10.454,-18.387,-.02571321465+1.682))+.09132*uv.cross(vv)
    strokes=[(-.216,.41,.216,.41),(.264,.361,.264,.049),(.264,-.049,.264,-.361),
             (-.216,-.41,.216,-.41),(-.264,-.049,-.264,-.361),(-.264,.049,-.264,.361),(-.216,0.,.216,0.)]
    bits=[63,6,91,79,102,109,125,7,127,111]
    def lamp(k):
        if k['route'] is None:return False
        d=max(0.,min(234.,k['route']))
        t=min(1.,d/16.)
        val=round(24.*t*t*(3.-2.*t) if speed else d)
        return (bits[(val//10**(count-1-j))%10]>>b)&1
    for speed,count,h,pitch,x,y,rgb,name in [(True,2,.052,.045,-.224,.001,(.412,.664,.749),'KM/H'),
                                             (False,3,.048,.03933333,-.031,-.028,(1.,.476,.125),'M')]:
        m,_=emissive('Telemetry · '+name,rgb,1.53)
        for j in range(count):
            center=datum+uv*(x+(j-(count-1)/2.)*pitch)+vv*y
            for b,(x0,y0,x1,y1) in enumerate(strokes):
                va=center+(x0*uv+y0*vv)*h;vb=center+(x1*uv+y1*vv)*h
                w=.052*h*((y1-y0)*uv-(x1-x0)*vv).normalized()
                along=(vb-va).normalized()*.031*h
                corners=[va-along-w,vb+along-w,vb+along+w,va-along+w]
                data=bpy.data.meshes.new('Filament')
                data.from_pydata(corners,[],[(0,1,2,3)])
                data.materials.append(m)
                o=put(f'{name} · column {j+1} / {b+1}',data,c);o.parent=root
                switches(o,lamp)
    for f,dist in reduced([(k['f'],k['route']) for k in a.all_keys if k['route'] is not None]):
        root['Distance to hatch · m']=float(dist);ks(root,'["Distance to hatch · m"]',f)

def exhaust(root):
    c=col('06 A    /    FX     ·     Starbase burn',color=7)
    # Body-space mesh guides for the high-temperature core. The volume and
    # condensation in the optical master are integrated in starbase.metal.
    m,strength=emissive('Turbopump  /  throat',(.764,.866,1.),12.)
    light=bpy.data.lights.new('Burn spill','POINT');light.color=(1.,.487,.266);light.shadow_soft_size=3.
    l=put('Hot return light',light,c);l.parent=root;l.location=(0.,0.,-5.)
    running=lambda k:'Carrier' in k['rigs'] and k['power']>.002
    switches(l,running)
    for f,p in reduced([(k['f'],k['power']) for k in a.all_keys if 'Carrier' in k['rigs']]):
        strength.default_value=14.*p;ks(strength,'default_value',f)
        light.energy=2.8e5*p;ks(light,'energy',f)
    profile=[(0.,.561),(-.36,.58),(-2.44,.38),(-3.68,.627),(-5.49,.443),(-9.,.719),(-15.,.804),(-24.,.112)]
    v=[];faces=[]
    for j,(z,r) in enumerate(profile):
        for i in range(24):
            q=2.*math.pi*i/24.
            v.append((r*math.cos(q),r*math.sin(q),z))
            if j:
                b=(j-1)*24+i;d=(j-1)*24+(i+1)%24
                faces.append((b,b+24,d+24,d))
    data=bpy.data.meshes.new('Return flame · layout')
    data.from_pydata(v,[],faces);data.materials.append(m)
    for i in range(3):
        angle=-math.pi/2.+2.*math.pi*i/3.
        o=put('Core '+str(i+1),data,c);o.parent=root;o.visible_shadow=False
        o.location=(.96*math.cos(angle),.96*math.sin(angle),-.34)
        switches(o,running)
        for f,p in reduced([(k['f'],k['power']) for k in a.all_keys if 'Carrier' in k['rigs']]):
            o.scale=(1.,1.,max(.001,p));ks(o,'scale',f)

def waterfront():
    # Light, water and fog guides for the playable 3D layout. The motion
    # of the tank farm and masts in the water comes from actual reflections.
    c=col('06 B    /    TIDE     ·     wet apron and reflected light',color=7)
    dates={s['slug']:(s['start'],s['end']) for s in a.SHOTS}
    def on(*codes):
        return lambda k:any(dates[z][0]<=k['f']<=dates[z][1] for z in codes)
    material,tree,shader=a.matbase('Water   /   dusk · shallow inlet')
    rgb=(.009,.025,.048,1.)
    shader.inputs['Base Color'].default_value=rgb
    material.diffuse_color=rgb
    shader.inputs['Roughness'].default_value=.103
    shader.inputs['IOR'].default_value=1.334
    shader.inputs['Metallic'].default_value=.12
    geom=a.vecnode(tree,'ShaderNodeNewGeometry','Coast coordinates',-1132,145)
    flow=a.vecnode(tree,'ShaderNodeVectorMath','Wind direction',-920,205)
    flow.operation='MULTIPLY'
    flow.inputs[1].default_value=(.391,1.548,1.)
    a.conn(tree,geom,'Position',flow,0)
    cell=a.noise(tree,flow,0,1.337,3.8,-637,36,'Moving wavelets')
    cell.noise_dimensions='4D'
    for frame in (1,212,249,302,375,432):
        cell.inputs['W'].default_value=(frame-249)/24.*.433
        ks(cell.inputs['W'],'default_value',frame)
    a.bump(tree,cell,shader,.068,.319)
    mesh=bpy.data.meshes.new('Inlet   /   water surface')
    mesh.from_pydata([(-2400.,-2150.,-.25),(2400.,-2150.,-.25),(2400.,1550.,-.25),(-2400.,1550.,-.25)],[],[(0,1,2,3)])
    mesh.materials.append(material)
    water=put('Lagoon   /   sea level',mesh,c)
    water['Optical guide']='Salt water · rendered as a ray-traced plane in coast.metal'
    switches(water,on('A05','A06'))
    # A single finite haze region. Keep it out of the orbital and Mars shots.
    mist,tree,shader=a.matbase('Vapour   /   coastal backlight')
    tree.nodes.remove(shader)
    node=a.vecnode(tree,'ShaderNodeVolumePrincipled','Damp air',105,0)
    node.inputs['Color'].default_value=(.563,.631,.731,1.)
    node.inputs['Anisotropy'].default_value=.617
    geom=a.vecnode(tree,'ShaderNodeNewGeometry','Space',-1073,145)
    noise=a.noise(tree,geom,'Position',.093,4.6,-735,36,'Vapour fronts')
    noise.noise_dimensions='4D'
    shape=a.vecnode(tree,'ShaderNodeMapRange','Veil',-311,71)
    shape.inputs[1].default_value=.38;shape.inputs[2].default_value=.786
    shape.inputs[3].default_value=.000021
    a.conn(tree,noise,'Fac',shape,0);a.conn(tree,shape,0,node,'Density')
    a.conn(tree,node,0,tree.nodes.get('Material Output'),'Volume')
    for f,density in [(1,.014),(76,.017),(84,.011),(106,.011),(107,.003),(150,.002),(152,.0024),
                      (212,.0031),(213,.012),(248,.009),(249,.0034),(302,.0021),(303,.007),(374,.004),(432,.001)]:
        shape.inputs[4].default_value=density
        noise.inputs['W'].default_value=(f-1)*.0051
        ks(shape.inputs[4],'default_value',f);ks(noise.inputs['W'],'default_value',f)
    mesh=bpy.data.meshes.new('Vapour   /   bounds')
    mesh.from_pydata([(i*96.,j*82.,k) for k in (1.,176.) for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]],[],
        [(0,3,2,1),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])
    mesh.materials.append(mist)
    plume=put('Sea mist   /   guide',mesh,c)
    plume.display_type='WIRE';plume.hide_select=True
    switches(plume,on('A01','A02','A08','A03','A04','A09','A05','A06','A07'))
    lamp=bpy.data.lights.new('Contact flare','POINT')
    lamp.shadow_soft_size=.039;lamp.color=(1.,.27,.064)
    o=put('Slide spark   /   first touch',lamp,c)
    o.location=(-.27,-5.911,97.832)
    switches(o,on('A03'))
    for f,watts in [(121,0.),(123,.37),(124,96.),(125,56.),(128,12.),(132,.537),(135,0.)]:
        lamp.energy=watts;ks(lamp,'energy',f)

def ending(cam):
    c=col('08    /    END     ·     66 frames',color=1)
    inside=lambda k:k['f']>=2455
    backing=bpy.data.meshes.new('Black backing')
    backing.from_pydata([(-5,-3,-11),(5,-3,-11),(5,3,-11),(-5,3,-11)],[],[(0,1,2,3)])
    backing.materials.append(emissive('Black',(.0,.0,.0),.0)[0])
    wall=put('Cut to black',backing,c);wall.parent=cam;switches(wall,inside)
    for i,words in enumerate(a.data['words']):
        face=bpy.data.curves.new('End line '+str(i+1),'FONT')
        face.body=words;face.align_x='CENTER';face.align_y='CENTER'
        face.size=.302
        m,strength=emissive('End print '+str(i+1),(.96,.931,.897) if i!=2 else (1.,.728,.455),1.85)
        face.materials.append(m)
        for f,p in [(2455,0.),(2458,1.85),(2515,1.85),(2520,0.)]:
            strength.default_value=p;ks(strength,'default_value',f)
        o=put(words,face,c);o.parent=cam;o.location=(0.,.34277*(1-i),-10.)
        switches(o,inside)

def documents():
    msg="""THE RELAY    /    星际接力       24 fps    ·    105 s     /    4096 × 1716

V3   /   Camera blocking and editable sets    |    镜头、模型、场景与动作
01–432       A   The catch               Starbase 双回收
433–912      B   The refill              轨道加注
913–1488     C   The fire                近火与再入
1489–2016    D   The last 234 metres     着陆与 R-04
2017–2454    E   Home                    脚印、双船、瞳孔与门灯
2455–2520        End card                黑底三行

D08 starts on frame 1873. The passenger-side camera slides towards the
driver. The horizon and the instrument panel share the curved shield.
The reflected readout cuts to the working dashboard at frame 1919.
The two angles share one smoked shield until the cut to the brake.

E04 now uses a 14-pose performance and a moving solar-filter edge. See
03 PERFORMANCE for the guide. Scrub 2305–2400, with the lamp at 2364.

The revised first act follows the edit markers, including A08 and A09.
In the Starbase collection the gantry, B23, S43, rails and their carrier
are independent. Look in 06 B for the lagoon, sea mist and strike light.

Scrub the timeline in Camera View. Markers select the correct lens.
See 01 CUT for exact frames and 02 SOURCES for credits. Empty parents
drive the moving sets. The two arms, two receiving rails, lock shoes,
all six wheels, both boots and the seven-segment display are geometry.
Use the camera settings for focal length, focus marks and iris.

This project contains the 3D stage. To recut the finished picture with
sound, open THE-RELAY-Edit.blend. Cycles lighting, exhaust, atmosphere,
decals and planetary depth are layout approximations. The movie uses
a custom Metal renderer with the same source meshes and shot tracks.
The final print also has optical titles, grade, diffusion and halation.

摄影机随时间线标记切换。分镜见 01 CUT。切换材质预览可看镀膜与屏幕，
在着陆场首次加载全精度石块时请留出时间。场景按米建模，行星按视角缩放。
三维工程用于修改机位、模型和动画。成片的雾、等离子、反射与胶片响应
由未随包发布的 Metal 程序计算。Cycles 预览与成片有视觉差异。剪辑及音轨见 THE-RELAY-Edit.blend。

An independent work of fiction. No actual mission is depicted.
"""
    bpy.data.texts.new('00 START HERE').write(msg)
    bpy.data.texts.new('01 CUT').write('\n\n'.join(
        f"{s['slug']}    {s['start']:04}–{s['end']:04}    {s['cn']}    /    {s['en']}\n{s['direction']}   {s['beat']}"
        for s in a.SHOTS))
    bpy.data.texts.new('02 SOURCES').write((BASE/'CREDITS.md').read_text())

def main():
    s=install()
    report(bpy.app.version_string)
    cams=cameras()
    materials=a.mats()
    pilot_path=[k for x in a.SHOTS if x['slug'] in ('D08','D09') for k in x['keys']]
    a.look.road_glass(materials,pilot_path);a.env()
    bodies=library(materials)
    import portrait
    portrait.install(s)
    instrument(bodies['R-04']);exhaust(bodies['Carrier']);waterfront()
    a.lights();a.effects()
    from wake import draft
    draft(bodies['R-04'],(col,put,a.form,switches,a.matbase))
    from ion import build
    build(bodies['C02'],(col,put,a.form,switches,a.swatch,a.colorRamp,a.conn,a.matbase,a.noise,a.vecnode,a.all_keys,ks))
    planets=col('07    /    ORBIT     ·     two worlds',color=6)
    a.orb(planets,True);a.orb(planets,False)
    for shot in a.SHOTS:
        for f in [shot['start'],shot['end']]:
            s.view_settings.exposure=.43*math.log2(shot['gain']/1.19)
            ks(s.view_settings,'exposure',f)
    ending(cams[len(a.SHOTS)])
    documents();a.frame_up(cams)
    s.frame_set(20);s.camera=cams[1];bpy.context.view_layer.objects.active=cams[1]
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type=='VIEW_3D':
                v=area.spaces.active;v.region_3d.view_location=(0.,0.,91.)
                v.region_3d.view_rotation=cams[1].matrix_world.to_quaternion()
                v.region_3d.view_distance=119.;v.region_3d.view_perspective='CAMERA'
    bpy.context.view_layer.update()
    report('Saving',len(bpy.data.objects),'objects',sum(len(m.polygons) for m in bpy.data.meshes),'unique faces')
    temp=a.OUT.with_suffix('.partial.blend')
    temp.parent.mkdir(exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(temp),compress=True,relative_remap=False)
    temp.replace(a.OUT)
    report('DONE',a.OUT.stat().st_size)
if __name__=='__main__':main()
