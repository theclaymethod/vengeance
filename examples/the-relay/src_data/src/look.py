"""Physical surface and lens library for the self-contained Cycles set.
Masks are metre-registered to parts. The edge signal uses real crease and boundary
flags, never tessellation diagonals. The compositor uses the same front element as
the plate camera. No external image lookup is needed when opening the blend.
"""
from pathlib import Path
from functools import lru_cache
import bpy
import numpy as np
import weather,ochre
from palette import coats

@lru_cache(None)
def stock(name):
    sources={'Portrait':'lambertian.jpg','Pores':'bump-lowRes.png'}
    path=Path('Assets/sources')/sources[name] if name in sources else Path('Assets/stock')/(name+'.png')
    im=bpy.data.images.load(str(path.resolve()),check_existing=True)
    im.name='KST / '+name
    if name!='Portrait':
        im.colorspace_settings.name='Non-Color'
        im.alpha_mode='CHANNEL_PACKED'
    im.pack()
    im.filepath='//plates/'+path.name
    return im

class Graph:
    def __init__(self,tree):
        self.nt=tree
    def node(self,kind,name,x,y):
        a=self.nt.nodes.new('ShaderNode'+kind)
        a.location=x,y;a.label=name;a.name=name
        return a
    def put(self,n,key,value):
        if isinstance(value,bpy.types.NodeSocket):
            self.nt.links.new(value,n.inputs[key])
        else:n.inputs[key].default_value=value
    def math(self,op,a,b,x,y,name=None,clamp=False):
        p=self.node('Math',name or op.title(),x,y)
        p.operation=op;p.use_clamp=clamp
        self.put(p,0,a);self.put(p,1,b)
        return p.outputs[0]
    def mix(self,name,fac,a,b,x,y,mode='MIX'):
        n=self.node('MixRGB',name,x,y);n.blend_type=mode
        self.put(n,0,fac);self.put(n,1,a);self.put(n,2,b)
        return n.outputs[0]
    def triplanar(self,name,scale,x,y):
        pos=self.node('TexCoord','Machining datum',x-468,y)
        size=self.node('VectorMath','Metre scale',x-249,y)
        size.operation='SCALE'
        self.put(size,0,pos.outputs['Object']);self.put(size,'Scale',scale)
        img=self.node('TexImage',name,x,y)
        img.image=stock(name);img.projection='BOX';img.projection_blend=.19
        self.put(img,'Vector',size.outputs[0])
        parts=self.node('SeparateXYZ','Channels',x+276,y)
        self.put(parts,0,img.outputs[0])
        return (*parts.outputs,img.outputs[1])
    def relief(self,name,value,strength,dist,x,y,other=None,invert=False):
        a=self.node('Bump',name,x,y)
        self.put(a,'Strength',strength);self.put(a,'Distance',dist)
        self.put(a,'Height',value);a.invert=invert
        if other:self.put(a,'Normal',other)
        return a.outputs[0]
    def slot(self,bs,which):
        s=bs.inputs[which]
        if s.is_linked:return s.links[0].from_socket
        if s.type=='RGBA':return tuple(s.default_value)
        return s.default_value

def wear_attr(m,file,v,t,mi):
    amount=ochre.deposit(file,v)
    if amount is not None:
        silt=m.attributes.new('KST_silt','FLOAT','POINT')
        silt.data.foreach_set('value',amount)
    if 54 in mi:
        meridian=(v[:,6]%1.)/.374-1.
        if file.parent.name=='stop' and file.name.startswith('06 Crew'):
            # Same circular coordinate pair as the E04 Metal material.
            # The original Cycles nodes consume the sine component.
            iris=np.flatnonzero(np.floor(v[:,6])==56)
            assert len(iris)==2016
            angle=(v[iris,6]-56.)*(2.*np.pi/.75)
            meridian[iris]=np.sin(angle)
            az=np.zeros(len(v),dtype='f')
            az[iris]=np.cos(angle)
            cosine=m.attributes.new('KST_iris_cos','FLOAT','POINT')
            cosine.data.foreach_set('value',az)
        for key,field in [('KST_polar',v[:,7]),('KST_meridian',meridian)]:
            polar=m.attributes.new(key,'FLOAT','POINT')
            polar.data.foreach_set('value',np.ascontiguousarray(field,dtype='f'))
    if 60 in mi:
        pupil=m.attributes.new('KST_pupil','FLOAT','POINT')
        radial=np.where((v[:,6]==6.)&(v[:,7]>1.9),v[:,7]-2.,0.)
        pupil.data.foreach_set('value',np.ascontiguousarray(radial,dtype='f'))
    if 61 in mi:
        inner=m.attributes.new('KST_inner','FLOAT','POINT')
        radial=np.where((v[:,6]==25.)&(v[:,7]>=8.),v[:,7]-8.,0.)
        inner.data.foreach_set('value',np.ascontiguousarray(radial,dtype='f'))
    if 62 in mi:
        emitter=m.attributes.new('KST_prism','FLOAT','POINT')
        emitter.data.foreach_set('value',np.ascontiguousarray(v[:,7],dtype='f'))
    # A face scan stores UV in the two continuous vertex channels.
    if 1 in mi:
        tone=m.attributes.new('KST_ore','FLOAT','POINT')
        tone.data.foreach_set('value',np.ascontiguousarray(np.clip(v[:,7],.01,.99),dtype='f'))
    if file.parent.name.startswith('wheel'):
        # The radial chart is measured before parenting or rotation.
        rad=m.attributes.new('KST_contact','FLOAT','POINT')
        rad.data.foreach_set('value',np.hypot(v[:,1],v[:,2]).astype('f'))
    if 34 in mi:
        lane=m.attributes.new('KST_lane','FLOAT','POINT')
        lane.data.foreach_set('value',np.ascontiguousarray(v[:,7]-5.,dtype='f'))
    if 53 in mi:
        uv=m.uv_layers.new(name='Portrait')
        a=v[t.ravel(),6:8].copy()
        a[:,0]=(a[:,0]-53.)/.79;a[:,1]=1.-a[:,1]
        a[(mi!=53).repeat(3)]=0.
        uv.data.foreach_set('uv',a.ravel())
    # The pressurised garments and skin have their own surface treatment.
    family=weather.family(file.parent.name,file.stem)
    if not family or file.stem.startswith('06 Crew') or file.stem.startswith('08 • pilot'):return
    if family not in (1,2,3,4,5,6,7,8,9,10,12,13,14):return
    flags=weather.mask(file,v,t)&7
    if not flags.any():return
    pos=v[t,:3]
    length=np.linalg.norm(pos[:,[1,2,0]]-pos[:,[2,0,1]],axis=2)
    area=np.linalg.norm(np.cross(pos[:,1]-pos[:,0],pos[:,2]-pos[:,0]),axis=1)
    # Barycentric distance to each of three candidate edges. A value of 1
    # falls to zero at 1.8 mm, or closer on the glove and instrument bodies.
    width=.00091 if family in (12,13) else .0033 if family==14 else .00106 if family in (1,2,3,5,6,8,9) else (.0027 if family==10 else .00186)
    heights=area[:,None]/np.maximum(1.e-8,length)/width
    data=np.broadcast_to((flags[:,None,None]&np.array([1,2,4],dtype='u2'))!=0,(len(t),3,3)).astype('f')
    for i in range(3):data[:,i,i]*=1.-heights[:,i]
    attr=m.attributes.new('KST_edge','FLOAT_VECTOR','CORNER')
    attr.data.foreach_set('vector',data.ravel())

def portrait(g,b):
    uv=g.node('UVMap','Skin coordinates',-1041,291);uv.uv_map='Portrait'
    for j,key in enumerate(('Portrait','Pores')):
        img=g.node('TexImage',key,-774,310-412*j)
        img.image=stock(key);g.put(img,0,uv.outputs[0])
        if j:g.put(b,'Normal',g.relief('Pores',img.outputs[0],.36,.0004,-236,-86))
        else:
            c=g.mix('Warmth under polycarbonate',.68,img.outputs[0],(1.,.88,.79,1.),-419,267,'MULTIPLY')
            g.put(b,'Base Color',c)
    g.put(b,'Subsurface Weight',.126);g.put(b,'Subsurface Scale',.0039)
    g.put(b,'Subsurface Radius',(1.,.458,.213))
    g.put(b,'Specular IOR Level',.292)

def visor(g,b,i,keys):
    pane=i==58;lens=i==59
    streak,chip,soil,_=g.triplanar('Scuffs',.937 if pane else 3.28,-1416,627)
    scratch=g.math('MULTIPLY',streak,.316 if not lens else .151,-816,689,'Hairline scatter')
    g.put(b,'Roughness',g.math('ADD',scratch,.047 if i==44 else .069,-603,592))
    g.put(b,'Normal',g.relief('Fine tracks',streak,.24,.000033,-403,386,invert=True))
    g.put(b,'Metallic',.86 if i==44 else .731)
    transparent=g.node('BsdfTransparent','View into cabin' if pane else 'Clear lamina',-69,631)
    transparent.inputs[0].default_value=(.924,.942,.963,1.) if pane else (.924,.945,.967,1.)
    facing=g.node('LayerWeight','Fresnel',-1495,146)
    facing.inputs['Blend'].default_value=.24
    weight=g.math('MULTIPLY',facing.outputs[0],(.181 if pane else .614),-1208,182,'Grazing reflection')
    if i==44:
        slide=g.node('Value','Shade retraction',-1357,-196)
        previous=None
        for j,k in enumerate(keys):
            val=k['clear']
            if val==previous and j+1<len(keys) and keys[j+1]['clear']==val:continue
            slide.outputs[0].default_value=val
            slide.outputs[0].keyframe_insert(data_path='default_value',frame=k['f'])
            previous=val
        opacity=g.math('MULTIPLY',slide.outputs[0],-.96,-1092,-166,'Gold coating')
        opacity=g.math('ADD',opacity,1.039,-885,-147,'Shade opacity')
        colour=(.969,.698,.385,1.)
        if len(keys)==2520:
            # Local ray hit in the same coordinates as fly.metal. The
            # retraction parameter turns a rim across the pressure dome.
            # Other shots retain the original fixed coating.
            active=g.node('Value','E04 / active',-1785,-556)
            for f,z in ((2304,0.),(2305,1.),(2400,1.),(2401,0.)):
                active.outputs[0].default_value=z
                active.outputs[0].keyframe_insert(data_path='default_value',frame=f)
            gate=active.outputs[0]
            p=g.node('TexCoord','E04 / helmet frame',-3263,-877)
            d=g.node('VectorMath','E04 / hinge',-3033,-865)
            d.operation='SUBTRACT'
            g.put(d,0,p.outputs['Object']);g.put(d,1,(.006,.019,1.718))
            v=g.node('SeparateXYZ','E04 / sightline',-2828,-869)
            g.put(v,0,d.outputs['Vector'])
            a=g.math('MULTIPLY',slide.outputs[0],2.59,-2891,-1262,'E04 / travel')
            a=g.math('ADD',a,-1.23,-2697,-1262,'E04 / radians')
            c=g.math('COSINE',a,0.,-2428,-1207,'E04 / cosine')
            s=g.math('SINE',a,0.,-2428,-1407,'E04 / sine')
            z=g.math('MULTIPLY',v.outputs['Z'],c,-2207,-1041,'E04 / lift')
            y=g.math('MULTIPLY',v.outputs['Y'],s,-2207,-1249,'E04 / sweep')
            x=g.math('MULTIPLY',v.outputs['X'],.014,-2207,-799,'E04 / bank')
            h=g.math('SUBTRACT',z,y,-2003,-1141,'E04 / arc')
            h=g.math('ADD',h,x,-1791,-974,'E04 / moving rim')
            edge=g.node('MapRange','E04 / 2.6 mm lip',-1547,-901)
            edge.interpolation_type='SMOOTHSTEP';edge.clamp=True
            for j,z0 in enumerate([h,-.0013,.0013,.129,.918]):g.put(edge,j,z0)
            adjust=g.math('SUBTRACT',edge.outputs[0],opacity,-1197,-715,'E04 / gold lamina')
            delta=g.math('MULTIPLY',adjust,gate,-969,-546,'E04 / film gate')
            opacity=g.math('ADD',opacity,delta,-805,-336,'E04 / shield',True)
            colour=g.mix('E04 / dusk',gate,colour,(.614,.714,.833,1.),-461,-588)
        g.put(b,'Base Color',colour)
    else:
        opacity=.086 if lens else .047
        g.put(b,'Base Color',(.486,.672,.819,1.))
    amount=g.math('ADD',weight,opacity,-632,-54,'Reflection',True)
    path=g.node('LightPath','Direct light',-586,-327)
    view=g.math('SUBTRACT',1.,path.outputs['Is Shadow Ray'],-316,-206,'Pass shadow rays')
    sig=g.math('MULTIPLY',amount,view,-86,-273,'Coating density')
    b.location=104,88
    mix=g.node('MixShader','Thin laminate',381,239)
    g.put(mix,0,sig);g.put(mix,1,transparent.outputs[0]);g.put(mix,2,b.outputs[0])
    g.put(g.nt.nodes.get('Material Output'),'Surface',mix.outputs[0])

def stone(g,b,i):
    g.put(b,'Specular IOR Level',.108 if i==1 else .055)
    grain=i==1
    a,b0,col,high=g.triplanar('rocky_trail' if grain else 'dry_ground_rocks',1.617 if grain else .431,-2088,-954)
    x,y,bed,deep=g.triplanar('rock_face_03' if grain else 'cliff_side',.481 if grain else .024,-2088,-1421)
    if grain:
        f=.54
    else:
        world=g.node('NewGeometry','Undisturbed normal',-1966,-1910)
        up=g.node('SeparateXYZ','Slope',-1698,-1906)
        g.put(up,0,world.outputs['Normal'])
        drop=g.math('SUBTRACT',.989,up.outputs[2],-1464,-1906)
        f=g.math('MULTIPLY',drop,2.986,-1200,-1908,'Exposed bedding',True)
    albedo=g.mix('Aeolian deposits',f,col,bed,-1264,-912)
    base=g.slot(b,'Base Color')
    if grain:
        oxide=g.node('Attribute','Oxide fraction',-2196,-1831)
        oxide.attribute_name='KST_ore'
        core=g.mix('Feldspar to basalt',oxide.outputs['Fac'],(.034,.041,.049,1.),(.351,.229,.159,1.),-1782,-1670)
        world=g.node('NewGeometry','Split surface',-2792,-1663)
        up=g.node('SeparateXYZ','Dust bearing face',-2539,-1671)
        g.put(up,0,world.outputs['Normal'])
        dust=g.math('MULTIPLY',up.outputs[2],.43,-2050,-2046,'Settled dust',True)
        air=g.math('ADD',dust,.14,-1820,-1995)
        base=g.mix('Dust above the fracture',air,core,base,-1301,-1754)
    base=g.mix('Dark fines',.891,base,albedo,-946,-910,'MULTIPLY')
    base=g.mix('Bleached dust',.52,base,(1.844,1.91,2.004,1.),-622,-939,'MULTIPLY')
    g.put(b,'Base Color',base)
    nrm=g.relief('Broken strata',deep,.478 if grain else .64,.0103 if grain else .738,-1178,-1344)
    nrm=g.relief('Gravel',high,.416 if grain else .619,.0053 if grain else .055,-846,-1316,nrm)
    _,_,grain_height,pigment=g.triplanar('Granules',1./.219,-1978,-2290)
    fine=g.relief('Cemented grains',grain_height,.297,.00112,-723,-2073,nrm)
    g.put(b,'Normal',fine)
    g.put(b,'Base Color',g.mix('Fine scatter',.13,base,pigment,-465,-1644,'MULTIPLY'))


def cloth(g,b,i):
    warp,fiber,dye,_=g.triplanar('Ripstop',7.75,-1750,-891)
    patina=g.mix('Trapped iron dust',.424,g.slot(b,'Base Color'),dye,-926,-788,'MULTIPLY')
    patina=g.mix('Filament glint',.29,patina,(1.428,1.281,1.16,1.),-616,-753,'MULTIPLY')
    g.put(b,'Base Color',patina)
    other=g.slot(b,'Normal')
    norm=g.relief('Ripstop grid',warp,.561,.00029,-582,-1055,
                  other if isinstance(other,bpy.types.NodeSocket) else None)
    g.put(b,'Normal',norm)
    g.put(b,'Sheen Weight',.193 if i==42 else .129)
    g.put(b,'Sheen Roughness',.698)

def paint(g,b,i):
    steel=i in (4,13,19,22,23,24,51)
    scale=.116 if i in (19,20,21,22,24) else (1.17 if i==23 else 1.851)
    scratch,pit,oxid,_=g.triplanar('Scuffs',scale,-2463,-1209)
    attr=g.node('Attribute','Real edge wear  /  m',-2261,-647)
    attr.attribute_name='KST_edge'
    sep=g.node('SeparateXYZ','Opposite creases',-2001,-653)
    g.put(sep,0,attr.outputs['Vector'])
    a=g.math('MAXIMUM',sep.outputs[0],sep.outputs[1],-1791,-609)
    a=g.math('MAXIMUM',a,sep.outputs[2],-1574,-606,'Contact edge',True)
    fleck=g.math('MULTIPLY',oxid,a,-1336,-661,'Burnishing',True)
    scar=g.math('ADD',pit,scratch,-1411,-1044)
    mask=g.math('ADD',scar,fleck,-1088,-994,'Tool damage',True)
    tap=g.math('MULTIPLY',mask,.571 if steel else .383,-844,-1022,'Clearcoat loss')
    dull=g.mix('Oxide',.237,g.slot(b,'Base Color'),oxid,-882,-644,'MULTIPLY')
    core=(.051,.037,.027,1.) if steel else (.331,.243,.154,1.)
    if i in (20,21,25,9):core=(.105,.059,.031,1.)
    g.put(b,'Base Color',g.mix('Substrate',tap,dull,core,-479,-644))
    patch=g.math('MULTIPLY',oxid,.225 if steel else .098,-910,-1293,'Oxide gloss')
    patch=g.math('ADD',tap,patch,-651,-1275)
    g.put(b,'Roughness',g.math('ADD',g.slot(b,'Roughness'),patch,-390,-1182,'Roughness',True))
    old=g.slot(b,'Normal')
    g.put(b,'Normal',g.relief('Pits',mask,.229,.00076 if i!=19 else .004,-521,-1503,
                              old if isinstance(old,bpy.types.NodeSocket) else None,True))
    if steel:g.put(b,'Anisotropic',.46 if i in (19,23) else .177)
    if i==23:g.put(b,'Metallic',.691)

def deposited(g,b,i):
    # Paintable low-frequency mass, multiplied by grain-scale variations.
    # The attribute is absent (zero) for optics, interiors and flight hardware.
    attr=g.node('Attribute','Local exposure to dust',-2189,1673)
    attr.attribute_name='KST_silt'
    fine=i in (9,17,25,42,43,45)
    _,_,mass,iron=g.triplanar('Granules',4.7 if fine else 2.86,-1966,1288)
    scratches,pits,patina,_=g.triplanar('Scuffs',3.761 if fine else 1.063,-1966,846)
    clouds=g.math('MULTIPLY',patina,1.392,-1392,1017,'Irregular loading')
    m=g.math('MULTIPLY',mass,1.126,-1384,1401)
    scar=g.math('MULTIPLY',scratches,.823,-1383,709)
    factor=g.math('ADD',clouds,m,-1128,1249)
    factor=g.math('ADD',factor,pits,-957,1001)
    bare=g.math('SUBTRACT',factor,scar,-855,1261,'Wiped areas')
    factor=g.math('MULTIPLY',attr.outputs['Fac'],bare,-584,1614,'Settled oxide',True)
    tint=g.mix('Sand and silt',iron,(.166,.095,.060,1.),(.399,.255,.162,1.),-1072,1826)
    muted=g.mix('Dust on field gear',factor,g.slot(b,'Base Color'),tint,-308,1056)
    g.put(b,'Base Color',muted)
    original=g.slot(b,'Roughness')
    delta=g.math('SUBTRACT',.835,original,-588,2018)
    variation=g.math('MULTIPLY',factor,delta,-311,2055)
    g.put(b,'Roughness',g.math('ADD',original,variation,-131,1481,'Bloom on paint',True))
    if i in (3,4,13,23,24,51):
        g.put(b,'Metallic',g.math('SUBTRACT',g.slot(b,'Metallic'),factor,-305,1822,'Specular loss',True))
    # Make the powder discontinuous outside the tread and bolt recesses.
    old=g.slot(b,'Normal')
    height=g.math('MULTIPLY',factor,mass,-550,814)
    g.put(b,'Normal',g.relief('Sediment',height,.259,.00051,-275,704,
          old if isinstance(old,bpy.types.NodeSocket) else None))

def ocular(g,b,i):
    # Globe coordinates follow the gaze. The small ridge at the eyelid has
    # its own high radial value and picks up a thin specular highlight.
    g.put(b,'Coat Weight',.748)
    g.put(b,'Coat Roughness',.063)
    g.put(b,'Coat IOR',1.337)
    g.put(b,'Roughness',.109)
    if i==55:
        g.put(b,'Base Color',(.0026,.0029,.003,1.))
        return
    a=g.node('Attribute','Meridian',-3100,-1260)
    a.attribute_name='KST_meridian'
    x=a.outputs['Fac']
    d=g.node('Attribute','Polar angle',-3100,-880)
    d.attribute_name='KST_polar'
    r=d.outputs['Fac']
    def ramp(v,lo,hi,px,py,tag):
        remap=g.node('MapRange',tag,px,py)
        remap.interpolation_type='SMOOTHSTEP'
        g.put(remap,0,v)
        g.put(remap,1,lo)
        g.put(remap,2,hi)
        return remap.outputs[0]
    def wave(x,r,fx,fr,y,tag):
        az=g.math('MULTIPLY',x,fx,-2770,y)
        lat=g.math('MULTIPLY',r,fr,-2770,y-216)
        phase=g.math('ADD',az,lat,-2531,y)
        return g.math('SINE',phase,0.,-2273,y,tag)
    if i==56:
        fine=wave(x,r,327.,-21.,-1382,'Radial fibres')
        wide=wave(x,r,141.,18.,-1862,'Iris stroma')
        fibers=g.math('ADD',fine,wide,-2002,-1513)
        detail=g.math('MULTIPLY',fibers,.149,-1761,-1497)
        detail=g.math('ADD',detail,.898,-1510,-1497)
        tint=ramp(r,.221,.364,-2067,-802,'Hazel')
        base=g.mix('Collarette',tint,(.154,.068,.021,1.),(.063,.101,.098,1.),-1784,-779)
        ring=ramp(r,.38,.46,-1772,-1117,'Outer rim')
        pigment=g.mix('Limbus',ring,base,(.008,.011,.014,1.),-1268,-1044)
        color=g.mix('Radial relief',1.,pigment,detail,-893,-1201,'MULTIPLY')
    else:
        vein=wave(x,r,21.086,1.171,-1472,'Conjunctiva')
        wobble=wave(x,r,17.55,13.1,-1936,'Vascular bed')
        edge=g.math('ABSOLUTE',vein,0.,-2049,-1485)
        line=ramp(edge,.012,.147,-1794,-1497,'Falloff')
        tip=g.math('SUBTRACT',1.,line,-1558,-1497)
        exposed=ramp(r,.547,.856,-2049,-1856,'Canthi')
        branch=g.math('MULTIPLY',exposed,wobble,-1769,-1932,clamp=True)
        mask=g.math('MULTIPLY',tip,branch,-1298,-1685)
        shade=ramp(r,.698,1.217,-2227,-823,'Subdermal blush')
        body=g.mix('Sclera',shade,(.359,.33,.308,1.),(.253,.144,.108,1.),-1971,-831)
        rim=ramp(r,.468,.55,-1981,-1135,'Iris margin')
        base=g.mix('Scleral sulcus',rim,(.212,.203,.186,1.),body,-1617,-823)
        local=g.mix('Canthal redness',mask,base,(.274,.158,.132,1.),-1090,-996)
        wet=g.math('GREATER_THAN',r,3.8,-1162,-1361)
        color=g.mix('Tear line',wet,local,(.158,.059,.042,1.),-753,-1186)
    g.put(b,'Base Color',color)

def finish(i,tree,bs,keys):
    g=Graph(tree)
    if i in (33,34):g.put(bs,'Specular IOR Level',.044)
    if i==34:road(g,bs)
    if i==53:portrait(g,bs)
    elif i in (54,55,56):ocular(g,bs,i)
    elif i in (44,58,59):visor(g,bs,i,keys)
    elif i in (0,1):stone(g,bs,i)
    elif i in (42,43):cloth(g,bs,i)
    elif i in (2,3,4,5,8,9,13,14,17,19,20,21,22,23,24,25,28,29,30,31,32,37,45,48,51):
        paint(g,bs,i)
    if i in ochre.SUBSTRATES:deposited(g,bs,i)

def road(g,b):
    datum=g.node('Attribute','Signed distance across lane',-1747,415)
    datum.attribute_name='KST_lane'
    dist=g.math('ABSOLUTE',datum.outputs['Fac'],0.,-1510,465)
    ax=g.math('SUBTRACT',dist,1.21,-1289,417,'Wheel centre')
    track=g.math('ABSOLUTE',ax,0.,-1085,417)
    tag=g.node('TexCoord','Survey coordinates',-2491,89)
    stream=g.node('VectorMath','Longitudinal ripples',-2266,108)
    stream.operation='MULTIPLY'
    g.put(stream,0,tag.outputs['Object']);g.put(stream,1,(3.1,.63,.79))
    n=g.node('TexNoise','Wheel chatter',-2070,87)
    g.put(n,0,stream.outputs[0]);g.put(n,'Scale',4.8);g.put(n,'Detail',5.)
    g.put(n,'Roughness',.712)
    g.put(n,'Distortion',.161)
    offset=g.math('MULTIPLY',n.outputs['Fac'],.314,-1602,98)
    ragged=g.math('ADD',track,offset,-823,311)
    rut=g.math('SUBTRACT',.589,ragged,-617,351)
    worn=g.math('MULTIPLY',rut,3.16,-363,361,'Compressed soil',True)
    step=g.math('SUBTRACT',datum.outputs['Fac'],6.,-1167,861,'Sole pressure',True)
    worn=g.math('MAXIMUM',step,worn,-148,652,'Shear',True)
    r,s,albedo,h=g.triplanar('rocky_trail',.619,-1981,-392)
    col=g.mix('Crushed regolith',worn,(.334,.191,.115,1.),(.18,.106,.069,1.),-893,18)
    detailed=g.mix('Pebbles',.613,col,albedo,-676,-81,'MULTIPLY')
    earthy=g.mix('Iron tint',.7,detailed,(1.716,1.802,1.876,1.),-404,-107,'MULTIPLY')
    form=g.relief('Flattened fines',n.outputs[0],.26,.0037,-771,-438)
    clod=g.relief('Broken grit',h,.211,.0032,-391,-515,form)
    _,_,aggregate,spots=g.triplanar('Granules',1./.217,-2121,-955)
    _,_,rough,plain=g.triplanar('Granules',1./.02741328,-2121,-1391)
    _,_,pressed,fines=g.triplanar('Granules',1./.01317261,-2121,-1889)
    color=g.mix('Unbroken and disturbed sand',worn,plain,fines,-1258,-1593)
    surface=g.mix('Cohesion',worn,rough,pressed,-953,-1885)
    dust=g.mix('Aggregate pigment',.196,earthy,spots,-633,-999,'MULTIPLY')
    color=g.math('MULTIPLY',color,1.976,-939,-1518,'Grain pigment')
    foot=g.mix('Two grain scales',.361,dust,color,-371,-1268,'MULTIPLY')
    nrm=g.relief('Loose aggregates',aggregate,.357,.00108,-899,-787,clod)
    # Bridge the gap from the individual fines to the modelled pebbles.
    # BOX projection avoids stretching across the inclined walls of each cut.
    # Scale and falloff are shared with the two coarse classes in verge.metal.
    _,_,small,ore=g.triplanar('Granules',1./.04211,-2121,-2356)
    _,_,large,chips=g.triplanar('Granules',1./.0773,-2121,-2789)
    wind=g.node('TexNoise','Pockets of coarser sand',-1871,-3161)
    g.put(wind,'Vector',tag.outputs['Object']);g.put(wind,'Scale',127.)
    g.put(wind,'Detail',3.4);g.put(wind,'Roughness',.714)
    bank=g.math('SUBTRACT',wind.outputs[0],.411,-1615,-2986)
    cover=g.math('MULTIPLY',bank,2.54,-1381,-2967,'Windrows',True)
    buried=g.math('MULTIPLY',worn,.518,-1263,-2545,'Lug pressure')
    mass=g.math('SUBTRACT',1.,buried,-1050,-2501,'Above the surface',True)
    grain=g.mix('Mineral sorting',cover,ore,chips,-1229,-2241)
    color=g.math('MULTIPLY',grain,2.,-956,-2192,'Coarse grain pigment')
    pigment=g.mix('Exposed grains',mass,foot,color,-457,-2142,'MULTIPLY')
    ridge=g.mix('Slumped lip',cover,small,large,-986,-2824)
    strength=g.math('MULTIPLY',mass,.66,-692,-2470,'Damp the troughs')
    nrm=g.relief('Fine relief',surface,.529,.000187,-382,-1727,nrm)
    g.put(b,'Base Color',pigment)
    g.put(b,'Normal',g.relief('Cast sand',ridge,strength,.000241,-189,-2497,nrm))

def grousers(m,tree,b):
    # Identity stays with the drum. The polished land is only a few mm
    # high, so a world-space Z gradient would turn over a clean rim.
    g=Graph(tree)
    attr=g.node('Attribute','Machined radius',-1954,381)
    attr.attribute_name='KST_contact'
    radius=g.math('SUBTRACT',attr.outputs['Fac'],.642,-1685,397)
    crown=g.math('MULTIPLY',radius,146.,-1454,394,'Worn rim',True)
    cut,pit,deposits,_=g.triplanar('Scuffs',1.27,-2012,-268)
    _,_,micro,fleck=g.triplanar('Granules',1./.276,-2012,-861)
    score,chips,stains,_=g.triplanar('Scuffs',3.741,-2012,-1561)
    scratch=g.math('ADD',cut,pit,-1684,-352)
    scratch=g.math('ADD',scratch,score,-1385,-1183,'Secondary scuff')
    mask=g.math('MULTIPLY',scratch,1.087,-1459,-371)
    polish=g.math('ADD',mask,crown,-1118,382,'Friction polish',True)
    shell=g.mix('Anodised drum',polish,(.028,.034,.039,1.),(.311,.351,.359,1.),-798,191)
    sand=g.mix('Iron deposits',fleck,(.185,.106,.061,1.),(.361,.216,.123,1.),-847,-429)
    dark=g.math('SUBTRACT',1.,polish,-1088,-123)
    grit=g.math('ADD',chips,stains,-1361,-1451,'Trapped grains')
    grit=g.math('MULTIPLY',grit,micro,-1031,-1482)
    coat=g.math('ADD',deposits,grit,-747,-1211)
    cover=g.math('MULTIPLY',coat,dark,-842,-131)
    cover=g.math('MULTIPLY',cover,.368,-611,-121,'Adhering sand',True)
    tint=g.mix('Accumulated dust',cover,shell,sand,-323,36)
    dull=g.math('SUBTRACT',.583,g.math('MULTIPLY',polish,.303,-933,615),-691,624)
    rough=g.math('ADD',dull,cover,-396,625)
    oxide=g.math('SUBTRACT',.726,cover,-351,-247)
    nrm=g.relief('Pitted alloy',scratch,.297,.00053,-974,-716,None,True)
    grain=g.relief('Fines on drum',micro,.316,.00054,-461,-655,nrm)
    g.put(b,'Base Color',tint);g.put(b,'Normal',grain)
    g.put(b,'Metallic',oxide);g.put(b,'Roughness',rough)
    g.put(b,'Anisotropic',.229)
    m.diffuse_color=(.073,.073,.072,1.);m.metallic=.6;m.roughness=.53

def brushed(material,tree,b):
    g=Graph(tree)
    g.put(b,'Metallic',.823)
    g.put(b,'Anisotropic',.34)
    src=g.node('TexCoord','Fixed to sheet',-1988,581)
    p=g.node('SeparateXYZ','Elevation',-1644,655)
    g.put(p,0,src.outputs['Object'])
    scale=g.node('VectorMath','Long rolling direction',-1706,282)
    scale.operation='MULTIPLY'
    g.put(scale,0,src.outputs['Object']);g.put(scale,1,(.754,.467,39.6))
    n=g.node('TexNoise','Directional hairlines',-1459,235)
    g.put(n,'Vector',scale.outputs[0]);g.put(n,'Scale',3.97);g.put(n,'Detail',3.83)
    g.put(n,'Roughness',.594)
    g.put(n,'Distortion',.029)
    r,s,ox,_=g.triplanar('Scuffs',1.29,-1923,-374)
    pat=g.math('MULTIPLY',ox,.571,-1071,602)
    height=g.math('ADD',pat,p.outputs[2],-836,638)
    low=g.math('SUBTRACT',1.543,height,-646,567,'Wheel spray',True)
    low=g.math('MULTIPLY',low,.716,-367,523)
    sheet=g.mix('Satin steel',n.outputs[0],(.438,.439,.444,1.),(.621,.625,.656,1.),-1047,258)
    g.put(b,'Base Color',g.mix('Settled dust',low,sheet,(.183,.087,.042,1.),-357,183))
    g.put(b,'Roughness',g.math('ADD',.233,g.math('MULTIPLY',low,.28,-622,-114),-416,-107))
    scratch=g.math('ADD',r,s,-1122,-463)
    grain=g.relief('Mill direction',n.outputs[0],.22,.00014,-847,-429)
    g.put(b,'Normal',g.relief('Scoring',scratch,.36,.00037,-514,-441,grain,True))
    material.diffuse_color=(.532,.538,.545,1.);material.metallic=.823;material.roughness=.237

def road_glass(materials, pilot_path=None):
    """A smoked, fixed visor behind the windscreen. The walking EVA's gold
    shade remains animated. Only the Mars set uses this daylight camera package."""
    pilot=materials[44].copy()
    pilot.name='44a   /   R-04 · smoked driver shield'
    pilot.node_tree.animation_data_clear()
    n=pilot.node_tree.nodes
    glass=n['Shade retraction'].outputs[0]
    glass.default_value=.386
    if pilot_path is not None:
        # Preserve the same solar coating across both interior angles.
        sample=pilot_path
        assert [k['f'] for k in sample]==list(range(1873,1985))
        assert all(k['clear']==sample[0]['clear'] for k in sample)
        for frame,value in [(1872,.386),(1873,sample[0]['clear']),(1984,sample[-1]['clear']),(1985,.386)]:
            glass.default_value=value
            glass.keyframe_insert(data_path='default_value',frame=frame)
    n['Principled BSDF'].inputs['Base Color'].default_value=(.107,.216,.289,1.)
    n['Principled BSDF'].inputs['Metallic'].default_value=.81
    n['Clear lamina'].inputs[0].default_value=(.61,.701,.79,1.)
    materials['pilot']=pilot
    materials[58].node_tree.nodes['View into cabin'].inputs[0].default_value=(.672,.721,.788,1.)

def objective(m,nt,bs):
    # Same ground-glass edge map for the two instruments on each side.
    # Dark backing with coated front element, no lamp or baked reflection.
    m.diffuse_color=(.004,.008,.014,1.)
    g=Graph(nt)
    aperture=g.node('Attribute','Pupil radius',-1944,672)
    aperture.attribute_name='KST_pupil'
    radius=aperture.outputs['Fac']
    rim=g.math('SUBTRACT',radius,.756,-1723,657)
    ring=g.math('MULTIPLY',rim,4.51,-1510,647,'Inside the baffle',True)
    _,_,deposit,pits=g.triplanar('Granules',13.81,-1863,108)
    cloud=g.math('MULTIPLY',deposit,1.05,-1190,123)
    speck=g.math('MULTIPLY',pits,1.09,-1190,-89)
    powder=g.math('ADD',speck,cloud,-971,258)
    fine=g.math('MULTIPLY',ring,powder,-778,322)
    veil=g.math('MULTIPLY',fine,.239,-578,373,'Peripheral deposit',True)
    tint=g.mix('Anti-reflection coating',radius,(.928,.966,.981,1.),(.865,.849,.948,1.),-1133,712)
    color=g.mix('Sheltered dust',veil,tint,(.191,.087,.034,1.),-322,305)
    g.put(bs,'Base Color',color)
    g.put(bs,'Metallic',0.)
    g.put(bs,'IOR',1.53)
    g.put(bs,'Transmission Weight',g.math('SUBTRACT',.998,veil,-548,19,'Under the cover'))
    g.put(bs,'Roughness',g.math('ADD',.029,veil,-310,89))
    g.put(bs,'Coat Weight',g.math('SUBTRACT',.741,veil,-300,-119))
    g.put(bs,'Coat Roughness',.039)
    g.put(bs,'Coat Tint',(.792,.917,.976,1.))

def inner_element(m,nt,bs):
    # Clear overcoat above a black trap. The retaining lip casts a real
    # shadow on this surface, behind the refracting protective crown.
    m.diffuse_color=(.005,.012,.019,1.)
    g=Graph(nt)
    a=g.node('Attribute','Secondary element',-1392,-542)
    a.attribute_name='KST_inner'
    rim=g.math('POWER',a.outputs['Fac'],3.3,-1150,-546)
    tint=g.mix('Deposited dielectric',rim,(.0018,.0037,.0057,1.),(.016,.009,.021,1.),-916,-541)
    g.put(bs,'Base Color',tint)
    g.put(bs,'Roughness',.094)
    g.put(bs,'Specular IOR Level',.237)
    g.put(bs,'Coat Tint',(.476,.637,.89,1.))
    g.put(bs,'Coat Weight',.413)
    g.put(bs,'Coat Roughness',.062)

def diffuser(m,nt,bs):
    m.diffuse_color=(.968,.46,.16,1.)
    g=Graph(nt)
    a=g.node('Attribute','Amber Fresnel bands',-859,-690)
    a.attribute_name='KST_prism'
    g.put(bs,'Base Color',(.451,.172,.053,1.))
    g.put(bs,'Roughness',.226)
    g.put(bs,'Emission Color',(1.,.459,.176,1.))
    g.put(bs,'Emission Strength',g.math('MULTIPLY',a.outputs['Fac'],1.73,-572,-687))

def sleeve(m,nt,b,metallic):
    """A parametric braid on a transported frame. The period is in metres
    and stays constant as the service cable turns and changes direction."""
    g=Graph(nt)
    az=g.node('Attribute','Circumference',-1574,0);az.attribute_name='KST_azimuth'
    dist=g.node('Attribute','Length  /  m',-1574,-321);dist.attribute_name='KST_arc'
    turns=g.math('MULTIPLY',az.outputs['Fac'],14.*np.pi*2.,-1320,0)
    pitch=g.math('MULTIPLY',dist.outputs['Fac'],(102. if metallic else 73.)*np.pi*2.,-1320,-321)
    if metallic:
        A=g.math('ADD',turns,pitch,-1090,0,'Left hand')
        B=g.math('SUBTRACT',turns,pitch,-1090,-321,'Right hand')
        a=g.math('SINE',A,0.,-870,0);b0=g.math('SINE',B,0.,-870,-321)
        relief=g.math('MULTIPLY',a,b0,-650,-174,'Over / under')
    else:
        relief=g.math('COSINE',pitch,0.,-630,-171,'Spiral grooves')
    patch=g.math('MULTIPLY',relief,.123 if metallic else .079,-419,-322)
    g.put(b,'Roughness',g.math('ADD',patch,.312 if metallic else .57,-196,-211))
    g.put(b,'Normal',g.relief('Sheath',relief,.46,.00049,-183,-589))
    g.put(b,'Metallic',.84 if metallic else .042)
    m.diffuse_color=(.409,.39,.341,1.) if metallic else (.019,.021,.024,1.)
    g.put(b,'Base Color',tuple(m.diffuse_color))

def inserts(library):
    """Coatings confined to the three close pieces. Keep linked animation on
    the switched lights, but tint their emission through the individual lens."""
    def variant(key,original,label):
        m=library[original].copy()
        m.name=f'{original:02}   /   '+label
        library[key]=m
        return m.node_tree.nodes['Principled BSDF'],Graph(m.node_tree)
    # Printed face under a non-glare polymer film. Buried magnesium nicks
    # retain the raised edge mask. Do not send the reflection of the sun
    # through the black printing of the whole hatch.
    b,g=variant('card',3,'7A · low gloss ink')
    g.put(b,'Specular IOR Level',.104)
    g.put(b,'Metallic',g.math('MULTIPLY',g.slot(b,'Metallic'),.083,-31,1806,'Buried alloy'))
    g.put(b,'Roughness',g.math('ADD',g.slot(b,'Roughness'),.206,-35,1371,'Diffusion layer',True))
    ink=g.mix('Carbon ink',.61,g.slot(b,'Base Color'),(.003,.004,.006,1.),-78,1037)
    g.put(b,'Base Color',ink)
    b,g=variant('legend',28,'Airlock · phosphorescent lettering')
    g.put(b,'Emission Color',(.484,.715,1.,1.))
    g.put(b,'Emission Strength',.034)
    for i in (38,39,41):
        b,g=variant(('jewel',i),i,'Airlock · recessed status lens')
        rgb=g.slot(b,'Emission Color')
        g.put(b,'Emission Color',tuple(x*f for x,f in zip(rgb,(.27,.28,.34,1.))))
    for i in (36,41,47):
        b,g=variant(('berth',i),i,'Airlock · light through shutters')
        # The north window is open, the two flanking blinds are lowered.
        density=g.node('Attribute','Transmittance',-695,196)
        density.attribute_name='KST_blind'
        tint=g.mix('Warm diffuser',density.outputs['Fac'],(0.,0.,0.,1.),(.21,.069,.007,1.),-364,185)
        g.put(b,'Emission Color',tint)
