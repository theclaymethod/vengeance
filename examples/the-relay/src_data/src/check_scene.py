"""Reopen the native scene with Blender. Check both sides of every edit."""
import bpy,numpy as np,json,sys
from pathlib import Path
from collections import Counter
base=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(base/'src'))
import geometry
D=geometry.layout()
S=bpy.context.scene
assert 'THE RELAY' in S.name
assert (S.frame_start,S.frame_end,S.render.fps,S.render.resolution_x,S.render.resolution_y)==(1,2520,24,4096,1716)
assert len(S.timeline_markers)==len(D['shots'])==len(bpy.data.cameras)==37
marks={m.frame:m.camera for m in S.timeline_markers}
rigs={o.get('Rig'):o for o in S.objects if o.type=='EMPTY' and o.get('Rig')}
meshes=[o for o in S.objects if o.get('Part ID')]
static=[o for o in S.objects if o.get('Surface set')]
packed=[im for im in bpy.data.images if im.source=='FILE']
assert packed and all(im.packed_file for im in packed)
assert not bpy.data.libraries
assert all(t in bpy.data.texts for t in ('00 START HERE','01 CUT','02 SOURCES'))
assert all(o.parent in rigs.values() for o in meshes)
assert all('KST_polar' in m.attributes for m in bpy.data.meshes if m.get('kit') in ('stop','walk') and '06 Crew' in m.name)
counts=Counter();err=Counter()
def eq(a,b,name,tol=2e-4):
    e=np.max(np.abs(np.array(a)-np.array(b)))
    err[name]=max(float(e),err[name]);counts[name]+=1
    assert np.isfinite(e) and e<tol,(S.frame_current,name,a,b,e)
for shot in D['shots']:
    cam=marks[shot['start']]
    assert cam['Slate']==shot['slug']
    samples=[0,shot['frames']//2,-1]
    assert abs(cam['Shutter angle']-shot['shutter'])<1.e-4
    assert cam['Ray samples']==shot['n']
    if shot['slug'].startswith('A') or shot['slug'] in ('D08','D09','E04'):samples=list(range(shot['frames']))
    for j in samples:
        k=shot['keys'][j]
        S.frame_set(k['f'])
        assert S.camera==cam,(k['f'],cam,S.camera)
        eq(cam.location,k['eye'],'camera position')
        eq(cam.matrix_world.to_3x3(),k['basis'],'camera basis',2e-5)
        eq(cam.data.lens,k['focal'],'focal',2e-4)
        eq(cam.data.dof.focus_distance,k['focus'],'focus',2e-4)
        eq(cam.data.dof.aperture_fstop,k['stop'],'aperture')
        assert all(o.hide_render==(k['thrust']<0) for o in static)
        assert S.objects['Lagoon   /   sea level'].hide_render == (shot['slug'] not in ('A05','A06'))
        assert S.objects['Slide spark   /   first touch'].hide_render == (shot['slug']!='A03')
        assert S.objects['Sea mist   /   guide'].hide_render == (not shot['slug'].startswith('A'))
        for key,obj in rigs.items():
            expected=key in k['rigs']
            assert obj.hide_render!=expected and obj.hide_viewport!=expected,(k['f'],key)
            if not expected:continue
            p,Q,kits,tag=k['rigs'][key]
            eq(obj.location,p,'rig position')
            eq(obj.matrix_world.to_3x3(),Q,'rig basis',2e-5)
        files={(obj['Rig'],obj['Part ID']) for obj in meshes if not obj.hide_render}
        should={(label,rel) for label,(_,_,_,tag) in k['rigs'].items() for rel in D['pieces'][tag]}
        assert files==should,(k['f'],list(files^should)[:9])
        if shot['slug'] in ('D08','D09'):
            pilot=bpy.data.materials['44a   /   R-04 · smoked driver shield']
            assert pilot.users>0 and k['clear']==.177
            if k['f']<=1919:assert k['route']==234
            if k['f']==1984:assert k['route']==0
            eq(pilot.node_tree.nodes['Shade retraction'].outputs[0].default_value,k['clear'],'driver glass')
        if k['route'] is not None:eq(rigs['R-04']['Distance to hatch · m'],k['route'],'navigation')
    print('Read back',shot['slug'],len(samples),'frames',flush=True)
sys.path.insert(0,str(base/'src'))
import portrait
iris=portrait.examine(S)
report=dict(portrait=iris,file=Path(bpy.data.filepath).name,version=bpy.app.version_string,cameras=len(marks),
    project_frames=S.frame_end,checked_frames=counts['camera position'],packed_images=len(packed),
    rigs=len(rigs),objects=len(S.objects),meshes=len(bpy.data.meshes),
    unique_triangles=sum(len(m.loop_triangles) for m in bpy.data.meshes),
    validations=dict(counts),max_abs_error=dict(err))
print(report,flush=True)
(base/'build/scene-check.json').write_text(json.dumps(report,indent=2))
