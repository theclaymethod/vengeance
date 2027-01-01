"""Build one portable .blend. Run with factory startup in background. No movie, no drivers,
no Python required by the native scene, no absolute external libraries or add-ons."""
import os,sys,math,json,struct,collections
from pathlib import Path
BASE=Path(__file__).resolve().parent.parent
os.chdir(BASE)
sys.path.insert(0,str(BASE/'src'))
from palette import coats,emit
import look
import bpy
from mathutils import Vector,Matrix,Quaternion
import numpy as np
S=bpy.context.scene
import geometry
KITS=Path('Geometry')
def report(*args):
    print('KST  /',*args,flush=True)
def setup():
    global S
    bpy.ops.wm.read_factory_settings(use_empty=True)
    S=bpy.context.scene
    S.name='THE RELAY'
    bpy.context.preferences.filepaths.save_version=0
    bpy.context.preferences.edit.keyframe_new_interpolation_type='LINEAR'
    S.render.engine='CYCLES'
    S.cycles.samples=64
    S.cycles.preview_samples=12
    S.cycles.use_denoising=True
    S.cycles.max_bounces=5
    S.cycles.volume_bounces=0
    S.render.resolution_percentage=100
    S.render.resolution_x=data['width']
    S.render.resolution_y=data['height']
    S.render.fps=data['fps']
    S.render.image_settings.file_format='PNG'
    S.render.filepath='//stills/'
    S.render.film_transparent=False
    S.unit_settings.system='METRIC'
    S.unit_settings.scale_length=1.0
    S.frame_start=first
    S.frame_end=last
    S.frame_set(first)
    S.view_settings.view_transform='AgX'
    try:S.view_settings.look='AgX - Medium High Contrast'
    except TypeError:pass
    S['Guide']='Text Editor → 00 START HERE  ·  choose a shot via bound camera markers'
    S['Gate']='36 mm horizontal  ·  4096 x 1716  ·  24 fps  ·  square pixels'
    S['Coordinates']='Z up  ·  metres  ·  hub at world origin  ·  local flight sets at Z = 1600 m'
def col(name,parent=None,color=None):
    a=bpy.data.collections.new(name)
    (parent or S.collection).children.link(a)
    if color:a.color_tag='COLOR_%02d'%color
    return a
def put(name,d,c):
    o=bpy.data.objects.new(name,d);c.objects.link(o)
    return o
def ks(b,prop,f):
    b.keyframe_insert(data_path=prop,frame=int(f))
def reduced(items):
    # Endpoints of a constant span are sufficient. Preserve both sides of every edit.
    for i,(f,v) in enumerate(items):
        if i and i<len(items)-1 and v==items[i-1][1]==items[i+1][1]:continue
        yield f,v
def switches(obj,test):
    prev=None
    for k in all_keys:
        flag=bool(test(k))
        if flag==prev:continue
        obj.hide_render=obj.hide_viewport=not flag
        ks(obj,'hide_render',k['f']);ks(obj,'hide_viewport',k['f'])
        prev=flag
def move(o,keys):
    if not keys:return
    o.rotation_mode='QUATERNION'
    q=None
    for f,(p,m) in reduced(keys):
        R=Matrix(m)
        # The two arms are mirror assemblies. Preserve handedness in scale.
        reflected=R.determinant()<0.
        if reflected:R=R@Matrix.Diagonal((-1.,1.,1.))
        quat=R.normalized().to_quaternion()
        if q is not None and quat.dot(q)<0.:quat.negate()
        q=quat.copy()
        o.location=p;o.scale=R.to_scale();o.rotation_quaternion=q
        if reflected:o.scale.x*=-1.
        if len(keys)>1:
            ks(o,'location',f);ks(o,'rotation_quaternion',f);ks(o,'scale',f)
def vecnode(nt,kind,name,x,y):
    a=nt.nodes.new(kind)
    a.name=name;a.label=name;a.location=(x,y)
    return a
def conn(nt,a,i,b,j):
    nt.links.new(a.outputs[i],b.inputs[j])
def swatch(nt,name,x,y):
    n=vecnode(nt,'ShaderNodeValToRGB',name,x,y)
    return n
def colorRamp(node,c0,c1,p=.18,q=.81):
    r=node.color_ramp
    r.interpolation='EASE'
    r.elements[0].position=p;r.elements[0].color=(*c0,1)
    r.elements[1].position=q;r.elements[1].color=(*c1,1)
def matbase(name):
    m=bpy.data.materials.new(name)
    m.use_nodes=True;nt=m.node_tree
    bs=nt.nodes.get('Principled BSDF')
    bs.location=(120,20)
    nt.nodes.get('Material Output').location=(512,20)
    return m,nt,bs
def noise(nt,src,pin='Position',scale=2.,detail=5.,x=-682,y=55,name='Pitting'):
    a=vecnode(nt,'ShaderNodeTexNoise',name,x,y)
    conn(nt,src,pin,a,'Vector')
    a.inputs['Scale'].default_value=scale
    a.inputs['Detail'].default_value=detail
    a.inputs['Roughness'].default_value=.662
    return a
def bump(nt,n,b,dist=.018,strength=.39,x=-216,y=-305):
    bu=vecnode(nt,'ShaderNodeBump','Surface relief',x,y)
    bu.inputs['Distance'].default_value=dist
    bu.inputs['Strength'].default_value=strength
    conn(nt,n,'Fac',bu,'Height');conn(nt,bu,'Normal',b,'Normal')
def mats():
    materials={}
    for i,(name,base,r,met) in enumerate(coats):
        m,nt,bs=matbase(f'{i:02}  |  {name}')
        m.diffuse_color=(*base,1);m.roughness=r;m.metallic=met
        bs.inputs['Base Color'].default_value=(*base,1)
        bs.inputs['Metallic'].default_value=met
        bs.inputs['Roughness'].default_value=r
        if i==15:
            bs.inputs['Transmission Weight'].default_value=.51
            bs.inputs['IOR'].default_value=1.42
        if i in (6,27,44,19):
            bs.inputs['Coat Weight'].default_value=.15
            bs.inputs['Coat Roughness'].default_value=.091
        if i in (0,1):
            g=vecnode(nt,'ShaderNodeNewGeometry','World space',-1120,0)
            n=noise(nt,g,scale=.043 if not i else 2.613,detail=9.,y=142,name='Oxides and ledges')
            l=noise(nt,g,scale=.268 if not i else 7.7,detail=7.,y=-227,name='Stratification')
            t=vecnode(nt,'ShaderNodeMixRGB','Deposits',-411,197);t.inputs[0].default_value=.533
            conn(nt,n,'Fac',t,1);conn(nt,l,'Fac',t,2)
            o=swatch(nt,'Iron and feldspar',-184,250)
            if i==0:colorRamp(o,(.136,.074,.049),(.445,.255,.157),.283,.697)
            else:colorRamp(o,(.057,.047,.044),(.329,.209,.143),.267,.731)
            conn(nt,t,0,o,0);conn(nt,o,0,bs,'Base Color')
            b=noise(nt,g,scale=4.77 if not i else 14.2,detail=7.,x=-628,y=-592,name='Fine grain')
            bump(nt,b,bs,.121 if not i else .049,.58)
        elif i in (2,3,4,13,17,19,20,21,22,23,25,28,29,31,37,42,43,45,51):
            g=vecnode(nt,'ShaderNodeTexCoord','Object space',-1194,0)
            src=g;sock='Object'
            if i==19:
                src=vecnode(nt,'ShaderNodeVectorMath','Rolled sheet',-963,0)
                src.operation='MULTIPLY'
                src.inputs[1].default_value=(.351,.351,1.85);conn(nt,g,'Object',src,0);sock='Vector'
            pat=noise(nt,src,sock,scale=3.09 if i==19 else (92. if i in (42,43) else 6.7),y=68)
            k=swatch(nt,'Wear',-283,201)
            p1,p2=(.817,1.072) if i==19 else ((.53,1.17) if i in (20,21) else (.817,1.074))
            colorRamp(k,tuple(x*p1 for x in base),tuple(min(1.,x*p2) for x in base),.105,.826)
            conn(nt,pat,'Fac',k,'Fac');conn(nt,k,'Color',bs,'Base Color')
            if i==19:
                a=swatch(nt,'Anisotropic wear',-263,-29)
                colorRamp(a,(.128,)*3,(.291,)*3)
                conn(nt,pat,'Fac',a,0);conn(nt,a,0,bs,'Roughness')
                bump(nt,pat,bs,.0061,.32)
            if i in (42,43,20,25):bump(nt,pat,bs,.00081,.314)
        if i in emit:
            color,energy,how=emit[i]
            bs.inputs['Emission Color'].default_value=(*color,1.)
            power=bs.inputs['Emission Strength']
            power.default_value=energy
            if how!='always':
                events=[(k['f'],k[how] if how!='vacant' else 1-k['count']) for k in all_keys]
                for f,value in reduced(events):
                    power.default_value=energy*value;ks(power,'default_value',f)
                    rgb=tuple(min(1.,v*.27+color[j]*value*.93) for j,v in enumerate(base))
                    m.diffuse_color=(*rgb,1.);ks(m,'diffuse_color',f)
            else:m.diffuse_color=(*color,1.)
        look.finish(i,nt,bs,all_keys)
        materials[i]=m
    m,nt,bs=matbase('06a   /   display glass · smoked')
    bs.inputs['Metallic'].default_value=.47
    bs.inputs['Base Color'].default_value=(.011,.032,.045,1.)
    bs.inputs['Roughness'].default_value=.121
    m.diffuse_color=(.011,.032,.045,1.)
    materials['pane']=m
    m,nt,bs=matbase('06b   /   NAV · coated objective')
    look.objective(m,nt,bs)
    materials[60]=m
    m,nt,bs=matbase('06c   /   NAV · inner lens')
    look.inner_element(m,nt,bs)
    materials[61]=m
    m,nt,bs=matbase('10a   /   apron · amber diffuser')
    look.diffuser(m,nt,bs)
    materials[62]=m
    m,nt,bs=matbase('23a   /   R-04 · satin stainless')
    look.brushed(m,nt,bs)
    materials['chassis']=m
    m,nt,bs=matbase('24a   /   MG650 · sprung skin and grousers')
    look.grousers(m,nt,bs)
    materials['drum']=m
    # The number is printed 130 microns above the rolling cylinder. Weak
    # fluorescence keeps the transfer legible between the two lamp wells.
    m=materials[28].copy();m.name='28a   /   Occupancy · register transfer'
    bs=m.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Emission Color'].default_value=(1.,.699,.327,1.)
    bs.inputs['Emission Strength'].default_value=.129
    m.diffuse_color=(.872,.685,.376,1.)
    materials['numeral']=m
    for i,metallic in ((63,True),(64,False)):
        m,nt,bs=matbase('23b   /   7A · counterwound wire' if metallic else '25a   /   7A · electrical jacket')
        look.sleeve(m,nt,bs,metallic)
        materials[i]=m
    look.inserts(materials)
    return materials
def form(name,v,t):
    m=bpy.data.meshes.new(name)
    def send(seq,key,a,dtype):
        seq.foreach_set(key,np.ascontiguousarray(a,dtype=dtype).ravel())
    m.vertices.add(len(v))
    send(m.vertices,'co',v[:,:3],'f')
    m.loops.add(t.size)
    send(m.loops,'vertex_index',t,'i4')
    m.polygons.add(len(t))
    send(m.polygons,'loop_start',np.arange(0,t.size,3,dtype='i4'),'i4')
    m.update(calc_edges=True)
    return m
def piece(file,materials):
    v,t=geometry.part(file.relative_to(KITS).as_posix())
    nv,nt=len(v),len(t)
    if file.parent.name=='stop' and file.name.startswith('06 Crew'):
        from macro_eye import lift
        v,t=lift(v,t)
        nv,nt=len(v),len(t)
    m=form(file.stem,v,t)
    mi=np.floor(v[t[:,0],6]).astype('i4')
    if file.parent.name=='console':
        mi[(mi==39)&(v[t[:,0],7]>12.5)]=32
    if file.parent.name=='rover':
        mi[(mi==6)&(v[t[:,0],7]<.51)]=58
        mi[(mi==6)&(v[t[:,0],7]>1.9)]=60
        if file.stem.startswith('05 '):
            mi[(mi==25)&(v[t[:,0],7]>7.9)]=61
    if file.parent.name=='habitat' and file.stem.startswith('14 '):
        mi[(mi==10)&(np.abs(np.abs(v[t[:,0],0])-4.)<.129)&(v[t[:,0],1]<-12.8)]=62
    if file.parent.name=='tiein' and file.stem.startswith('09 '):
        sleeve=v[t[:,0],7]>3.995
        assert set(mi[sleeve])=={23,25}
        mi[sleeve]=np.where(mi[sleeve]==23,63,64)
        for attr,values in [('KST_azimuth',(v[:,6]%1.)/.68),('KST_arc',(v[:,7]-4.)*.5)]:
            layer=m.attributes.new(attr,'FLOAT','POINT')
            layer.data.foreach_set('value',np.ascontiguousarray(np.where(v[:,7]>=4.,values,0.),dtype='f'))
    if file.parent.name=='entry' and file.stem.startswith('07 '):
        # Behind each shutter the low diffuser and the inspection slit have
        # distinct intensities. Use the values authored with the fixture.
        level=np.where(v[:,6]==41.,v[:,7]/.58,np.where(v[:,6]==47.,v[:,7]/2.53,v[:,7]/3.4))
        field=m.attributes.new('KST_blind','FLOAT','POINT')
        field.data.foreach_set('value',np.ascontiguousarray(np.clip(level,0.,1.),dtype='f'))
    look.wear_attr(m,file,v,t,mi)
    ids,idx=np.unique(mi,return_inverse=True)
    for i in ids:
        use='pane' if i==6 and file.stem not in ('01 Habitat','03 Lab') else i
        if i==23 and file.parent.name=='rover':use='chassis'
        if i==28 and file.parent.name=='drum':use='numeral'
        if file.parent.name=='entry':
            if i==28 and file.stem.startswith('03 '):use='legend'
            if i in (38,39,41) and file.stem.startswith('04 '):use=('jewel',i)
            if i in (36,41,47) and file.stem.startswith('07 '):use=('berth',i)
        if file.parent.name=='tiein' and i==3 and file.stem.startswith('04 '):use='card'
        if i in (9,24) and file.parent.name.startswith('wheel'):use='drum'
        if i==44 and file.parent.name=='rider' and 'pilot' in materials:use='pilot'
        m.materials.append(materials[use])
    if len(ids)>1:m.polygons.foreach_set('material_index',idx.astype('i4').ravel())
    # In the full-resolution library sharp edges are already split. Keep geometry
    # normals on stones and use custom vertex normals for the pressure skins.
    if 'Scree' not in file.name:
        m.polygons.foreach_set('use_smooth',np.ones(len(t),np.bool_))
        if len(v)<240000 and file.parent.name!='geology':
            m.normals_split_custom_set_from_vertices(v[:,3:6].tolist())
    m.update()
    m['kit']=file.parent.name
    m['triangles']=len(t)
    return m
def cameras():
    top=col('01    /    CAMERAS     ·     36 mm horizontal',color=4)
    objs={}
    for c in SHOTS:
        title=c['slug']+'    /    '+c['en']
        l=bpy.data.cameras.new(title)
        cam=put(title,l,top)
        objs[c['slug'] if 'parent' in c else c['id']]=cam
        l.type='PERSP';l.sensor_fit='HORIZONTAL';l.sensor_width=data['gate']
        l.lens=c['focal']
        l.dof.use_dof=True
        l.dof.aperture_fstop=c['stop']
        l.dof.aperture_ratio=c['anam']
        l.clip_start=.008 if c['id'] in (1,5,9,15,17,18,19) else .057
        l.clip_end=44600.
        l.display_size=.175 if c['id'] in (1,5,9,15,17,18,19) or c['slug'].startswith('R') or c['slug']=='D16' else 1.71
        l.show_passepartout=True;l.passepartout_alpha=1.
        move(cam,[(key['f'],(key['eye'],key['basis'])) for key in c['keys']])
        for key in c['keys']:
            l.dof.focus_distance=key['focus']
            ks(l,'dof.focus_distance',key['f'])
        cam['Shot']=c['id']
        cam['Title']=c['cn']
        cam['Story']=c['beat']
        cam['Camera notes']=c['direction']
        cam['Hero frame']=c['hold']
        cam['In']=c['start'];cam['Out']=c['end']
        cam['Still gain']=c['gain']
        cam['Slate']=c['slug']
        if 'parent' not in c:
            marker=S.timeline_markers.new(title,frame=c['start'])
            marker.camera=cam
        else:
            cam['Parent frame']=c['parentFrame']
    S.camera=objs[1]
    return objs
def env():
    world=bpy.data.worlds.new('Dust envelope · orbital void')
    S.world=world;world.use_nodes=True
    nt=world.node_tree
    bg=nt.nodes.get('Background');bg.location=(528,0)
    nt.nodes.get('World Output').location=(804,0)
    g=vecnode(nt,'ShaderNodeTexCoord','Sky vector',-834,163)
    a=vecnode(nt,'ShaderNodeSeparateXYZ','Altitude',-632,241);conn(nt,g,'Normal',a,'Vector')
    q=vecnode(nt,'ShaderNodeMath','Above horizon',-411,251);q.operation='MULTIPLY';q.inputs[1].default_value=-2.21
    conn(nt,a,'Z',q,0)
    t=swatch(nt,'Horizon scattering',-192,284);conn(nt,q,0,t,'Fac')
    colorRamp(t,(.78,.351,.172),(.139,.093,.067),.01,.945)
    v=vecnode(nt,'ShaderNodeVectorMath','Scatter axis',-624,-5);v.operation='DOT_PRODUCT';conn(nt,g,'Normal',v,0)
    u=swatch(nt,'Aureole',-301,-112)
    colorRamp(u,(0,0,0),(.467,.912,1.473),.747,1.)
    u.color_ramp.elements.new(.923).color=(.034,.086,.166,1.)
    u.color_ramp.elements.new(.983).color=(.132,.257,.457,1.)
    u.color_ramp.elements.new(.9975).color=(.453,.837,1.463,1.)
    u.color_ramp.elements[-1].color=(1.031,1.476,1.892,1.)
    u.color_ramp.interpolation='LINEAR'
    conn(nt,v,'Value',u,0)
    add=vecnode(nt,'ShaderNodeMixRGB','Gradient + aura',162,99);add.blend_type='ADD';add.inputs[0].default_value=1.
    conn(nt,t,0,add,1);conn(nt,u,0,add,2)
    disk=vecnode(nt,'ShaderNodeMath','Sun disc',-116,-418);disk.operation='GREATER_THAN'
    disk.inputs[1].default_value=.9999944;conn(nt,v,'Value',disk,0)
    sunlit=vecnode(nt,'ShaderNodeMixRGB','Photosphere',189,-427);sunlit.blend_type='ADD'
    sunlit.inputs[2].default_value=(46.,42.,38.,1.)
    conn(nt,disk,0,sunlit,0);conn(nt,add,0,sunlit,1)
    wind=vecnode(nt,'ShaderNodeVectorMath','High ice',-636,-636);wind.operation='MULTIPLY'
    wind.inputs[1].default_value=(1.15,3.,6.57);conn(nt,g,'Normal',wind,0)
    st=noise(nt,wind,'Vector',scale=4.8,detail=5.4,x=-410,y=-692,name='Cirrus')
    cir=swatch(nt,'Fine dust and ice',-196,-665)
    colorRamp(cir,(.043,.045,.059),(.862,.731,.677),.485,.689)
    conn(nt,st,0,cir,0)
    glaze=vecnode(nt,'ShaderNodeMixRGB','Optical depth',362,-216);glaze.blend_type='ADD'
    conn(nt,sunlit,0,glaze,1);conn(nt,cir,0,glaze,2);conn(nt,glaze,0,bg,0)
    for c in SHOTS:
        k=c['keys'][0]
        twilight=max(0.,min(1.,(.3-k['sun'][2])/.26))
        orbit=k['thrust']< -1.
        d=max(0.,min(1.,(.174-k['sun'][2])/.145))
        lo=tuple(np.array([1.34,.928,.536])*(1.-d)+np.array([.283,.316,.385])*d)
        hi=tuple(np.array([.449,.309,.233])*(1.-d)+np.array([.036,.079,.161])*d)
        for f in (c['start'],c['end']):
            for j,rgb in enumerate((lo,hi)):
                n=t.color_ramp.elements[j]
                n.color=(*rgb,1.);ks(n,'color',f)
            for j,(warm,cool) in enumerate([
                ((0.,0.,0.),(0.,0.,0.)),
                ((.071,.068,.049),(.029,.049,.074)),
                ((.271,.239,.202),(.143,.216,.317)),
                ((.619,.546,.46),(.387,.633,.961)),
                ((1.406,1.135,.851),(.91,1.38,1.96))]):
                pt=u.color_ramp.elements[j]
                pt.color=(*(a*(1.-d)+b*d for a,b in zip(warm,cool)),1.)
                ks(pt,'color',f)
            glaze.inputs[0].default_value=0. if orbit else .059-.045*twilight
            ks(glaze.inputs[0],'default_value',f)
            bg.inputs[1].default_value=.00081 if orbit else .923-.548*d
            ks(bg.inputs[1],'default_value',f)
            v.inputs[1].default_value=-Vector(k['sun']);ks(v.inputs[1],'default_value',f)
def orb(c,earth):
    """Horizon angular size matches the ray-space sphere at every control pose.
    Compress the interplanetary distance so viewport depth precision remains useful."""
    name='Earth' if earth else 'Mars'
    center=Vector((.057,.398,-.9821) if earth else (.456,1.24,-.934))
    flag=-3. if earth else -2.
    shot=SHOTS[6 if earth else 7]
    r=6200.
    physical=6371000. if earth else 3389500.
    # Twin seams allow independent interpolation of the two sides of the map.
    h,w=193,385
    angle=.437 if earth else 1.225
    offset=.543-.11 if earth else .292
    x,y=np.meshgrid(np.linspace(-math.pi,math.pi,w),np.linspace(-1.570791,1.570791,h))
    a=np.sin(x)*np.cos(y);b=-np.cos(x)*np.cos(y);d=np.sin(y)
    e,f=math.cos(angle),math.sin(angle)
    p=np.stack((a,b*e+d*f,-b*f+d*e),-1).reshape(-1,3)
    k=np.arange(h*w).reshape(h,w)[:-1,:-1]
    t=np.stack((k,k+1,k+w,k+1,k+w+1,k+w),-1).reshape(-1,3)
    m=form(name+' · tangent proxy',p*r,t)
    m.polygons.foreach_set('use_smooth',np.ones(len(t),np.bool_))
    uv=np.stack((offset+x/(2*math.pi),(.5 if earth else .466)+y/math.pi),-1).reshape(-1,2)
    u=m.uv_layers.new(name='Cylindrical map')
    u.uv.foreach_set('vector',uv[t.ravel()].astype('f').ravel())
    img=bpy.data.images.load(str(BASE/'Assets'/(name+'.jpg')))
    img.name=name+' · packed · Solar System Scope CC BY 4.0'
    img.pack();img.filepath='//packed/'+name+'.jpg'
    mat,nt,bs=matbase(name+'    /    mapped surface and limb')
    mat.diffuse_color=(.063,.32,.71,1.) if earth else (.65,.221,.097,1.)
    surface=vecnode(nt,'ShaderNodeTexImage','Packed cylindrical plate',-711,197)
    surface.image=img
    nt.nodes.remove(bs);surface.location=(-866,457)
    geom=vecnode(nt,'ShaderNodeNewGeometry','Normal',-1182,65)
    ang=vecnode(nt,'ShaderNodeVectorMath','Horizon angle',-893,-331);ang.operation='DOT_PRODUCT'
    conn(nt,geom,'Normal',ang,0);conn(nt,geom,'Incoming',ang,1)
    scatter=swatch(nt,'Thin upper atmosphere',-651,-242)
    colorRamp(scatter,(.871,1.33,2.65) if earth else (.78,.513,.337),(0.,0.,0.),.0,.562)
    scatter.color_ramp.elements.new(.152).color=(.046,.264,.818,1.) if earth else (.21,.119,.073,1.)
    scatter.color_ramp.elements.new(.311).color=(.027,.086,.211,1.) if earth else (.037,.021,.014,1.)
    conn(nt,ang,'Value',scatter,'Fac')
    solar=vecnode(nt,'ShaderNodeVectorMath','Local noon',-930,28);solar.operation='DOT_PRODUCT'
    conn(nt,geom,'Normal',solar,0);solar.inputs[1].default_value=shot['keys'][0]['sun']
    level=swatch(nt,'Light angle',-652,96)
    colorRamp(level,(.011,)*3,((1.051 if earth else 1.327),)*3,0.,1.)
    level.color_ramp.elements.new(.112).color=(.264,.264,.264,1.)
    conn(nt,solar,'Value',level,0)
    shading=vecnode(nt,'ShaderNodeMixRGB','Sunlit hemisphere',-365,370)
    shading.blend_type='MULTIPLY';shading.inputs[0].default_value=1.
    conn(nt,surface,0,shading,1);conn(nt,level,0,shading,2)
    back=vecnode(nt,'ShaderNodeMixRGB','Atmosphere over albedo',-83,54)
    back.blend_type='ADD';back.inputs[0].default_value=1.
    conn(nt,shading,0,back,1);conn(nt,scatter,0,back,2)
    light=vecnode(nt,'ShaderNodeEmission','Planetary radiance',172,59)
    conn(nt,back,0,light,'Color')
    conn(nt,light,0,nt.nodes.get('Material Output'),'Surface')
    m.materials.append(mat)
    o=put(name+'    ·    scaled for camera',m,c)
    o['Source']='Solar System Scope / INOVE CC BY 4.0   •   see 02 SOURCES'
    o['Framing radius']=r
    o['Optical radius m']=physical
    for key in all_keys:
        if key['thrust']!=flag and (earth or key['thrust']!=-1.5):continue
        pos=Vector((0.,.033,-1.0137)) if key['thrust']==-1.5 else center
        eye=Vector(key['eye'])
        o.location=eye+r*(pos-(eye-Vector((0.,-60.,1600.)))/physical)
        ks(o,'location',key['f'])
        solar.inputs[1].default_value=key['sun'];ks(solar.inputs[1],'default_value',key['f'])
    switches(o,lambda k:k['thrust']==flag or (not earth and k['thrust']==-1.5))
def lights():
    c=col('05    /    LIGHT     ·     dusk, street & cabin',color=1)
    def light(name,kind,location,rgb,p,size,aim=None):
        d=bpy.data.lights.new(name,kind)
        d.energy=p;d.color=rgb
        if kind=='SUN':d.angle=math.radians(size)
        elif kind=='AREA':d.size=size
        else:d.shadow_soft_size=size
        o=put(name,d,c);o.location=location
        if aim is not None:
            o.rotation_euler=(Vector(aim)-Vector(location)).to_track_quat('-Z','Y').to_euler()
        return o
    sun=light('Key   /   Sol','SUN',(0.,0.,62.),(1.,.817,.644),4.,.39)
    sun.rotation_mode='QUATERNION'
    bounce=light('Planet bounce','SUN',(40.,50.,1600.),(.271,.548,1.),.0,27.,(0.,0.,1650.))
    orbital_rim=light('Low orbit · edge','SUN',(15.,-24.,1608.),(.431,.591,1.),1.4,22.,(0.,0.,1600.))
    switches(orbital_rim,lambda k:k['thrust']< -1.)
    polar=light('Dusk   /   last blue','SUN',(-40.,42.,26.),(.347,.612,1.),.762,18.,(0.,0.,0.))
    switches(polar,lambda k:k['sun'][2]<.132 and k['thrust']>=0.)
    for shot in SHOTS:
        k=shot['keys'][0];s=Vector(k['sun'])
        d=k['night'];orb=k['thrust']< -1.
        for f in [shot['start'],shot['end']]:
            sun.rotation_quaternion=s.to_track_quat('Z','Y')
            ks(sun,'rotation_quaternion',f)
            sun.data.energy=5.8 if orb else 7.39*max(.113,min(1.,(s.z-.027)*3.87))
            sun.data.color=(1.,.961,.891) if orb else (1.,.896-.24*d,.732-.319*d)
            for prop in ['color','energy']:ks(sun.data,prop,f)
            bounce.data.energy=1.72 if orb else 0.
            bounce.data.color=(.176,.359,1.) if k['thrust']==-3. else (1.,.384,.221)
            ks(bounce.data,'energy',f);ks(bounce.data,'color',f)
    white=(.64,.831,1.);amber=(1.,.378,.091)
    q=data['door']
    light('Airlock   /   port','AREA',(0.,-14.83,5.1),white,128.,2.3,(0.,-12.5,2.))
    light('Doorplate   /   fill','AREA',(2.,-18.769,2.57),white,4.75,.411,(2.18,-18.,1.427))
    porch=light('Doorplate   /   arrival','AREA',(2.34,-18.534,q[2]+1.696),amber,.0,.454,(2.416,-18.261,q[2]+1.203))
    # At the instrument scale, model the hood throw as a narrow strip.
    # Camera reflections come from the row of actual emitters in the hood.
    def at_door(k):return 'Units' in k['rigs']
    switches(porch,lambda k:not at_door(k))
    hood=light('Airlock   /   warm strip','AREA',(2.278,-18.521,1.692),
               (.959,.471,.145),0.,.365,(2.284,-18.23,1.25))
    hood.visible_glossy=False
    hood.data.shape='RECTANGLE';hood.data.size_y=.085
    switches(hood,at_door)
    sky=light('Airlock   /   sky return','AREA',(1.05,-19.831,1.623),
              (.534,.783,1.),0.,1.12,(2.12,-18.22,1.31))
    sky.data.specular_factor=.23
    switches(sky,at_door)
    glow=light('Living quarters','POINT',(0.,-5.4,6.6),amber,0.,1.26)
    for f,v in reduced([(k['f'],k['count']) for k in all_keys]):
        hood.data.energy=4.45*v;sky.data.energy=7.55-v*3.44
        ks(hood.data,'energy',f);ks(sky.data,'energy',f)
        porch.data.energy=v*4.8;glow.data.energy=v*772.
        ks(porch.data,'energy',f);ks(glow.data,'energy',f)
    # Two shielded inspection strips. In the same appliance as the drums,
    # following the outer post. Invisible on camera, like other area sources.
    for x,side in ((-.0635,'Tens'),(.0635,'Units')):
        centre=Vector(q)+Vector((x,-.2694,1.458))
        lamp=light('Register   /   '+side,'AREA',centre,(1.,.695,.381),.029,.093,
                   centre+Vector((0.,.013,-.071)))
        lamp.data.shape='RECTANGLE'
        lamp.data.size_y=.003
        switches(lamp,lambda k:'Units' in k['rigs'])
    light('Conservatory','POINT',(-20.,0.,4.),(1.,.675,.276),1381.,2.)
    light('7A   /   service','AREA',(-20.1,76.2,4.856),white,27.,1.42,(-22.,78.,1.4))
    plant=light('7A   /   reflected sky','AREA',(-18.6,75.4,2.14),
                (.735,.841,1.),29.,2.91,(-20.2,78.1,1.7))
    switches(plant,lambda k:'tiein' in k['rigs'].get('Gas bench',[None,None,()])[2])
    for i,(x,y,z) in enumerate((data['alpha'],data['bravo'])):
        edge=light(f'Pad {i+1}   /   rim','AREA',(x+23.,y-17.,z+39.),(.56,.731,1.),4611.,7.4,(x,y,z+28.))
        edge.data.shape='RECTANGLE';edge.data.size_y=18.
        switches(edge,lambda k:k['thrust']>=0. and k['sun'][2]<.162)
        for j in range(4):
            a=math.pi*.5*(j+.5)
            u=x+36.61*math.cos(a);v=y+36.61*math.sin(a)
            o=light(f'Pad {i+1}   /   wash {j+1}','SPOT',(u,v,z+1.75),white if j%2 else (1.,.621,.357),26180.,.52,(x,y,z+22.))
            o.data.spot_size=math.radians(45.)
            o.data.spot_blend=.68
            if i:switches(o,lambda k:'B cage' in k['rigs'])
    # A bounce tied to the arriving passenger lift, as seen in the close-up.
    accent=light('Lift 02    /    reflected light','AREA',(111.,352.,17.),(.68,.821,1.),150.,1.63,(108.,355.8,16.4))
    switches(accent,lambda k:'Pioneer' in k['rigs'] and 'B cage' in k['rigs'] and k['rigs']['Pioneer'][0][1]>345.)
    # Use a sparse selection of supplementary light sources. All 100+ actual
    # fixtures are separate emissive surfaces, keyed to the pressure interlock.
    for j in range(8):
        v=4.+8.742*j*4
        x=72.+7.5*math.sin((v-86.)*.024)
        t=max(0.,min(1.,(v-175.)/95.))
        x+=13.*t*t*(3.-2.*t)
        for side in [-1,1]:
            o=light(f'Lane {j:02}  {side:+}','POINT',(x+side*4.22,v,.96+max(0.,(v-90.)*.028)),amber,16.,.27)
            switches(o,lambda k:k['power']>.5)
    for i in [-1.,1.]:
        o=light('Rover   /   lamp '+str(int(i)),'SPOT',(10.+i*.977,-21.156,.785),white,126.,.179)
        o.data.spot_size=math.radians(36.)
        o.data.spot_blend=.771
        red=light('Rover   /   tail '+str(int(i)),'POINT',(0.,0.,0.),(1.,.047,.006),2.31,.092)
        o.parent=red.parent=next(p for p in S.objects if p.get('Rig')=='R-04' and p.type=='EMPTY')
        o.location=(10.+i*.977,-21.156,.785)
        red.location=(10.+i*1.05,-13.78,1.644)
        o.rotation_euler=Vector((.047*i,-1.,-.183)).to_track_quat('-Z','Y').to_euler()
        switches(o,lambda k:'R-04' in k['rigs'])
        switches(red,lambda k:'R-04' in k['rigs'])
    # Diffuse bounce from the sunlit lane. Keep the vehicle keyed to the
    # road, including the change of direction at the bend. The soft source
    # sits above the window line, out of the cabin and out of specular rays.
    road=light('R-04   /   reflected skylight','AREA',(0.,0.,0.),(.897,.92,1.),384.,8.4)
    road.visible_glossy=False
    road.parent=next(p for p in S.objects if p.get('Rig')=='R-04' and p.type=='EMPTY')
    road.location=(15.7,-19.7,5.59)
    road.rotation_euler=Vector((-5.7,2.3,-4.52)).to_track_quat('-Z','Y').to_euler()
    switches(road,lambda k:bool(k['vehicle']))
    jet=light('Terminal descent · bounce','POINT',(108.,362.,22.),(1.,.546,.342),17134.,2.94)
    for k in all_keys:
        if k['thrust']<=0:continue
        jet.location=Vector(k['rigs']['C02'][0])-Vector((0.,0.,4.1));ks(jet,'location',k['f'])
    switches(jet,lambda k:k['thrust']>0.)
    return c
def effects():
    c=col('06    /    FX     ·     descent stand-ins',color=7)
    def relocate(name):
        o=bpy.context.object
        for old in list(o.users_collection):old.objects.unlink(o)
        c.objects.link(o);o.name=name
        o['Layout proxy']='Bounded volume. See original Metal still renderer for the signed-density plume.'
        switches(o,lambda k:k['thrust']>0.)
        return o
    # Tapered cores remain readable in solid mode. Soft emission layers wrap them.
    plume,nt,bs=matbase('Raptor    /    luminous core')
    plume.diffuse_color=(.421,.696,1.,1.)
    nt.nodes.remove(bs)
    flow=vecnode(nt,'ShaderNodeTexCoord','Unscaled jet',-1450,481)
    spread=vecnode(nt,'ShaderNodeVectorMath','XY offset',-1210,468);spread.operation='MULTIPLY'
    spread.inputs[1].default_value=(1.,1.,0.);conn(nt,flow,'Object',spread,0)
    radius=vecnode(nt,'ShaderNodeVectorMath','Radius',-1002,451);radius.operation='LENGTH'
    conn(nt,spread,'Vector',radius,0)
    length=vecnode(nt,'ShaderNodeSeparateXYZ','Height',-1250,152);conn(nt,flow,'Generated',length,0)
    expansion=vecnode(nt,'ShaderNodeMath','Divergence',-1040,99);expansion.operation='MULTIPLY_ADD'
    expansion.inputs[1].default_value=-2.04;expansion.inputs[2].default_value=3.13
    conn(nt,length,'Z',expansion,0)
    dist=vecnode(nt,'ShaderNodeMath','Normalized radius',-822,459);dist.operation='DIVIDE'
    conn(nt,radius,'Value',dist,0);conn(nt,expansion,0,dist,1)
    turb=noise(nt,flow,'Generated',scale=14.,detail=3.25,x=-988,y=-169,name='Mixing layer')
    noise_gain=vecnode(nt,'ShaderNodeMath','Eddy gain',-806,-121);noise_gain.operation='MULTIPLY_ADD'
    noise_gain.inputs[1].default_value=.61;noise_gain.inputs[2].default_value=-.302
    conn(nt,turb,0,noise_gain,0)
    rng=vecnode(nt,'ShaderNodeMath','Noisy distance',-651,476);rng.operation='ADD'
    conn(nt,dist,0,rng,0);conn(nt,noise_gain,0,rng,1)
    core=swatch(nt,'Profile',-465,508);colorRamp(core,(1.,)*3,(0.,)*3,0.,.803)
    core.color_ramp.elements.new(.457).color=(.135,.135,.135,1.)
    conn(nt,rng,0,core,0)
    energy=swatch(nt,'Core falloff',-538,159)
    colorRamp(energy,(.073,)*3,(1.,)*3,0.,1.)
    energy.color_ramp.elements.new(.59).color=(.275,.275,.275,1.)
    color=swatch(nt,'Exhaust colour',-457,-91)
    colorRamp(color,(.987,.457,.291),(.609,.771,1.),.08,.91)
    color.color_ramp.elements.new(.568).color=(.621,.463,1.,1.)
    for ramp in (energy,color):conn(nt,length,'Z',ramp,0)
    w=vecnode(nt,'ShaderNodeMath','Glow',-138,338);w.operation='MULTIPLY'
    conn(nt,core,0,w,0);conn(nt,energy,0,w,1)
    power=vecnode(nt,'ShaderNodeMath','Exposure',74,347);power.operation='MULTIPLY'
    power.inputs[1].default_value=13.7;conn(nt,w,0,power,0)
    glow=vecnode(nt,'ShaderNodeVolumePrincipled','Luminous gas',294,314)
    glow.inputs['Density'].default_value=.0
    conn(nt,color,0,glow,'Emission Color');conn(nt,power,0,glow,'Emission Strength')
    conn(nt,glow,'Volume',nt.nodes.get('Material Output'),'Volume')
    for j in range(3):
        a=math.pi*j*2/3.-1.431
        bpy.ops.mesh.primitive_cone_add(vertices=32,radius1=3.22,radius2=1.21,depth=1.)
        o=relocate('Raptor   /   plume '+str(j+1));o.data.materials.append(plume)
        for k in all_keys:
            if k['thrust']<=0:continue
            p=Vector(k['rigs']['C02'][0]);h=p.z-13.-.06
            o.location=p+Vector((.982*math.cos(a),.982*math.sin(a),-.501*h))
            o.scale=(1.,1.,h)
            ks(o,'location',k['f']);ks(o,'scale',k['f'])
    veil,nt,bs=matbase('Impact    /    illuminated regolith')
    nt.nodes.remove(bs)
    clouds=vecnode(nt,'ShaderNodeVolumePrincipled','Dust',145,0)
    clouds.inputs['Color'].default_value=(.775,.491,.316,1.)
    clouds.inputs['Anisotropy'].default_value=.119
    clouds.inputs['Emission Color'].default_value=(.729,.417,.224,1.)
    g=vecnode(nt,'ShaderNodeTexCoord','Eddy field',-925,24)
    tex=noise(nt,g,'Generated',scale=11.61,detail=6.,name='Advected noise')
    tex.noise_dimensions='4D'
    for k in all_keys:
        if k['thrust']<=0:continue
        tex.inputs['W'].default_value=k['f']*.00155
        ks(tex.inputs['W'],'default_value',k['f'])
    a=swatch(nt,'Ejecta',-264,107)
    colorRamp(a,(.0,)*3,(.145,)*3,.424,.631)
    conn(nt,tex,'Fac',a,0)
    vort=noise(nt,g,'Generated',scale=4.95,detail=6.,x=-658,y=-428,name='Rolling vortices')
    vort.inputs['Distortion'].default_value=.483
    b=swatch(nt,'Pockets of vacuum',-388,-407)
    colorRamp(b,(.005,)*3,(1.,)*3,.397,.596)
    conn(nt,vort,'Fac',b,0)
    body=vecnode(nt,'ShaderNodeMath','Particulates',-41,152);body.operation='MULTIPLY'
    conn(nt,a,0,body,0);conn(nt,b,0,body,1);conn(nt,body,0,clouds,'Density')
    alight=swatch(nt,'Light falloff',-282,-726)
    colorRamp(alight,(.022,)*3,(.312,)*3,.323,.685)
    conn(nt,vort,'Fac',alight,0)
    shimmer=vecnode(nt,'ShaderNodeMath','Reflected light',-26,-301)
    shimmer.operation='MULTIPLY'
    conn(nt,body,0,shimmer,0);conn(nt,alight,0,shimmer,1)
    conn(nt,shimmer,0,clouds,'Emission Strength')
    conn(nt,clouds,'Volume',nt.nodes.get('Material Output'),'Volume')
    bpy.ops.mesh.primitive_torus_add(major_segments=88,minor_segments=32,major_radius=28.,minor_radius=19.4)
    o=relocate('Surface interaction   /   dust roll')
    for v in o.data.vertices:
        theta=math.atan2(v.co.y,v.co.x)
        v.co.z=v.co.z*(.591+.154*math.sin(theta*7.1)+.061*math.sin(theta*21.7))
    o.data.materials.append(veil);o.display_type='WIRE'
    for k in all_keys:
        if k['thrust']<=0.:continue
        z=k['rigs']['C02'][0][2]-13.
        u=max(.12,min(1.,1.-(z-9.)/48.))
        o.location=(108.,362.,13.57)
        o.scale=(.89+.18*u,.89+.18*u,.21+1.18*u)
        ks(o,'scale',k['f'])
def frame_up(cams):
    H=next(s for s in SHOTS if s["id"]==14)
    S.frame_set(H['hold'])
    S.camera=cams[14]
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active=cams[14]
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type=='VIEW_3D':
                v=area.spaces.active
                v.clip_end=46200.;v.clip_start=.02
                v.overlay.show_overlays=False
                v.show_gizmo=False
                v.shading.type='SOLID';v.shading.light='STUDIO'
                v.shading.color_type='MATERIAL'
                v.shading.show_cavity=True;v.shading.cavity_type='BOTH'
                v.shading.show_specular_highlight=True
                v.shading.background_type='VIEWPORT'
                v.shading.background_color=(.174,.123,.083)
                v.region_3d.view_location=(102.,262.,11.6)
                v.region_3d.view_distance=29.
                v.region_3d.view_rotation=cams[14].matrix_world.to_quaternion()
                v.region_3d.view_perspective='CAMERA'
                v.region_3d.view_camera_zoom=13.
            elif area.type=='TEXT_EDITOR':
                area.spaces.active.text=bpy.data.texts.get('00 START HERE')
            elif area.type=='DOPESHEET_EDITOR':
                area.spaces.active.show_markers=True
    S.tool_settings.use_keyframe_insert_auto=False
    bpy.context.view_layer.update()
