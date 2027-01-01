// Street-level bodywork. Each family shares wheel contacts with the native car.
#include <simd/simd.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <vector>
#include <cstdio>
using namespace std;
using V = simd_float3;
#include "vehicle.h"

enum Finish : unsigned {
    Body=100, Window, Black, Alloy, Tail, Beam, Plate, Grille, Brake, Roof, Trim
};
struct Model {
    float width, nose, tail, belt, height, backGlass, roofBack, roofFront, chin;
};
constexpr Model fleet[] = {
    // Width is measured from the centreline. Axles stay at ±1.43 m.
    {.997, 2.33, 2.34, .948, 1.314, -2.00, -.80, .020, .126}, // fastback
    {.944, 2.35, 2.43, .99, 1.442, -1.70, -.88, .165, .17}, // saloon
    {.963, 2.21, 2.04, 1.02, 1.513, -1.91, -1.22, .265, .16}, // hatch
    {.988, 2.31, 2.39, 1.12, 1.615, -2.20, -1.54, .34, .205}, // touring
};

static vector<CarVertex> build(Model m, int family) {
    vector<CarVertex> mesh;
    auto quad = [&](V a,V b,V c,V d,V na,V nb,V nc,V nd,unsigned mat) {
        mesh.insert(mesh.end(), {{a,na,mat},{b,nb,mat},{c,nc,mat},
                                 {c,nc,mat},{b,nb,mat},{d,nd,mat}});
    };
    auto panel = [&](V a,V b,V c,V d,unsigned mat) {
        V n=simd_normalize(simd_cross(b-a,c-a));
        if(simd_dot(n,(a+b+c+d)*.25f-V{0,.68,0})<0) n=-n;
        quad(a,b,c,d,n,n,n,n,mat);
    };
    // Rounded rectangular plan sections, with a waist, flared fenders and
    // separate undertray. Each half runs from rear centre to front centre.
    struct Layer { float y, width, rear, front; unsigned mat; };
    const Layer levels[]={
        {m.chin,.84f,-.09f,-.08f,Black},{.22,.90f,-.11f,-.099f,Black},
        {.31,.951f,-.050f,-.043f,Black},{.36,.976f,-.020f,-.008f,Body},
        {.44,.966f,0,0,Body},{.55,.936f,-.012f,-.012f,Body},
        {m.belt-.235f,.995f,-.025f,-.028f,Body},
        {m.belt-.14f,1,0,-.04f,Body},{m.belt-.09f,.993f,.008f,-.064f,Body},
        {m.belt-.038f,.963f,-.012f,-.13f,Body},{m.belt,.909f,-.091f,-.26f,Body},
        {m.belt+.018f,.81f,-.24f,-.4f,Body},
    };
    for(float s:{-1.f,1.f}){
        auto section=[&](Layer l){
            float w=s*l.width*m.width, a=-m.tail-l.rear, b=m.nose+l.front;
            auto pt=[&](float x,float z){
                float zAxle=abs(z)-1.43f;
                float shoulder=expf(-zAxle*zAxle*4.4f);
                float arch=hypotf(zAxle,l.y-.344f);
                float flare=.034f*expf(-powf((arch-.398f)*12.f,2.f));
                float crown=clamp((l.y-.53f)*2.1f,0.f,1.f)*x*x;
                float wing=family==0?.094f:.064f;
                float fall=family==0?.31f:.207f;
                float h=l.y-fall*max(0.f,z-.78f)*max(l.y-.48f,0.f)
                     +crown*(wing*shoulder+.022f*max(0.f,-z-1.28f));
                float waist=expf(-powf((l.y-.56f)*7.f,2.f));
                float contour=.029f*shoulder*crown-.022f*(1.f-shoulder)*waist;
                return V{w*x+s*x*x*(flare+contour),h,z};
            };
            return array<V,19>{pt(0,a),pt(.38,a+.026),pt(.64,a+.083),pt(.80,a+.153),
                pt(.91,min(-1.5f,a+.234f)),pt(.97,min(-1.48f,a+.336f)),pt(1,min(-1.465f,a+.475f)),pt(1,-1.43),
                pt(.955,-.87),pt(.932,-.12),pt(.954,.86),pt(1,1.43),
                pt(.988,max(1.47f,b-.532f)),pt(.945,max(1.50f,b-.38f)),pt(.875,b-.255),pt(.76,b-.159),
                pt(.59,b-.087),pt(.33,b-.027),pt(0,b)};
        };
        vector<array<V,19>> rows;
        for(auto l:levels) rows.push_back(section(l));
        auto normal=[&](int i,int j){
            V along=rows[i][min(18,j+1)]-rows[i][max(0,j-1)];
            if(j==0 || j==18) along=V{along.x,0,0};
            V up=rows[min(int(rows.size())-1,i+1)][j]-rows[max(0,i-1)][j];
            return simd_normalize(simd_cross(up,along))*s;
        };
        for(int i=1;i<int(rows.size());i++) for(int j=1;j<19;j++)
            quad(rows[i-1][j-1],rows[i-1][j],rows[i][j-1],rows[i][j],
                 normal(i-1,j-1),normal(i-1,j),normal(i,j-1),normal(i,j),levels[i].mat);
        // Roll the shoulders into a crowned bonnet. Fade the stamped hood
        // creases to zero at both ends and keep the centre seam tangent.
        auto &top=rows.back();
        auto hood=[&](int j,float t){
            V rim=top[j];
            float z=rim.z;
            float mid=m.belt+.042f-(family==0?.31f:.207f)*max(0.f,z-.78f)*(m.belt-.462f);
            float rib=expf(-powf((t-.71f)*9.f,2.f))*clamp((z-1.f)*3.f,0.f,1.f);
            float span=min(1.f,abs(rim.x)*1.4f);
            mid=rim.y+(mid-rim.y)*span;
            return V{rim.x*t,mid+(rim.y-mid)*t*t+.009f*rib*(1.f-t)*3.f,z};
        };
        auto hoodNormal=[&](int j,float t){
            V across=hood(j,t+.01f)-hood(j,t-.01f);
            V along=hood(min(18,j+1),t)-hood(max(0,j-1),t);
            V n=simd_normalize(simd_cross(along,across))*s;
            return simd_normalize(n+normal(int(rows.size())-1,j)*powf(t,12.f));
        };
        // The first and last points already lie on the centreline.
        for(int j=2;j<18;j++){
            float u=0;
            for(float t:{.49f,.62f,.72f,.82f,1.f}){
                quad(hood(j-1,u),hood(j,u),hood(j-1,t),hood(j,t),
                     hoodNormal(j-1,u),hoodNormal(j,u),hoodNormal(j-1,t),hoodNormal(j,t),Body);
                u=t;
            }
        }
        for(int j:{0,18}){
            int k=j==0?1:17;
            V n={0,1,0};
            mesh.insert(mesh.end(),{{top[j],n,Body},{top[k],n,Body},{hood(k,0),n,Body}});
        }
        // Loft two tangent curves from the deck to the crown and down to
        // the cowl. The wagon carries its peak farther back than the coupe.
        struct Hoop { float z,y; };
        constexpr int peak=8, end=16;
        const float apex=(m.roofBack+m.roofFront)*.5f;
        const float base=m.belt-.016f;
        auto arch=[&](int i){
            bool rear=i<peak;
            float t=abs(i-peak)/float(peak), u=1-t;
            float e=rear?m.backGlass+.086f:1.24f, r=rear?m.roofBack:m.roofFront;
            float h=m.height-base;
            float fullness=rear && family>=2?.77f:.51f;
            float z=apex*u*u*u+3*r*u*u*t+3*(r+(e-r)*fullness)*u*t*t+e*t*t*t;
            float slope=rear && family>=2?.09f:.42f;
            float y=m.height-h*t*t*(t+3*u*slope);
            if(rear && family==3) y+=.056f*t*t*u*4.f;
            return Hoop{z,y};
        };
        auto hoop=[&](int i){
            auto [z,y]=arch(i);
            float t=(y-base)/(m.height-base);
            float tuck=.104f*powf(abs(i-peak)/float(peak),2.f);
            float sill=m.belt+.022f+.045f*max(0.f,-z-.58f);
            float foot=.847f-tuck, w=foot-.174f*t;
            float bow=(i<peak?.084f:.15f)*(i-peak)/peak;
            if(i==0 || i==end) {
                // Sink the base of each windscreen into the shoulder.
                y=m.belt-.105f;
                sill=y-.055f;
                foot-=.088f;
                w=foot-.014f;
            }
            float gutter=sill-.024f;
            float edge=max(gutter,y-.058f);
            return array<V,7>{{{s*(foot+.022f),sill-.10f,z},{s*foot,gutter,z},
              {s*(w+.046f*t),edge,z},{s*w,edge+.043f,z+bow*.06f},
              {s*w*.925f,y+.009f,z+bow*.22f},{s*w*.63f,y+.046f,z+bow*.65f},
              {0,y+.068f,z+bow}}};
        };
        auto glassNormal=[&](int i,int j){
            V along=hoop(min(i+1,end))[j]-hoop(max(i-1,0))[j];
            auto ring=hoop(i);
            V across=ring[min(j+1,6)]-ring[max(0,j-1)];
            if(j==6) across=V{-s,0,0};
            return simd_normalize(simd_cross(across,along))*s;
        };
        for(int i=1;i<=end;i++){
            auto a=hoop(i-1),b=hoop(i);
            for(int j=0;j<6;j++){
                bool roof=i>=5&&i<=11;
                unsigned mat=j==0?Body:j==1?(i<=2||i==end?Body:Window):
                    j<=3?Body:roof?(family==0?Roof:Body):Window;
                if(j>=1){
                    quad(a[j],b[j],a[j+1],b[j+1],glassNormal(i-1,j),glassNormal(i,j),
                         glassNormal(i-1,j+1),glassNormal(i,j+1),mat);
                }else panel(a[j],b[j],a[j+1],b[j+1],mat);
            }
        }
        // Follow the actual bumper rings, including the upturn over each
        // wheel. Each strip shares the body's corner stations.
        auto strip=[&](bool rear,float start,float finish,float low,float high,
                       float lift,float depth,unsigned mat){
            auto point=[&](float u,float t){
                int j=int(u);
                float layer=low+(high-low)*t+lift*u*u*.04f;
                int i=int(layer);
                auto sample=[&](int k){
                    V p=rows[i][k], q=rows[i+1][k];
                    return p+(q-p)*(layer-i);
                };
                V p=sample(rear?j:18-j), q=sample(rear?j+1:17-j);
                return p+(q-p)*(u-j)+V{s*depth*u*.19f,0,(rear?-depth:depth)};
            };
            for(float u=start;u<finish;){
                float v=min(finish,floorf(u)+1);
                panel(point(u,0),point(v,0),point(u,1),point(v,1),mat);
                u=v;
            }
        };
        float cut=family==0?0:1.03f;
        strip(true,cut,4.82f,5.90f,7.36f,.52f,.012f,Black);
        strip(true,cut+.015f,4.76f,6.77f,7.05f,.52f,.022f,Tail);
        strip(true,1.36f,4.38f,6.26f,6.49f,.49f,.029f,Tail);
        strip(true,0,3.18f,1.04f,2.22f,.50f,.009f,Grille);
        strip(false,1.08f,4.93f,5.34f,6.89f,.90f,.014f,Black);
        strip(false,1.17f,4.87f,6.22f,6.56f,.97f,.022f,Beam);
        strip(false,1.81f,4.27f,5.79f,6.01f,.84f,.022f,Beam);
        strip(false,0,family==0?2.24f:1.84f,2.61f,4.95f,-.48f,.026f,Grille);
        strip(false,0,3.88f,1.53f,1.82f,.38f,.010f,Trim);
        strip(false,2.75f,4.34f,2.47f,4.82f,.33f,.024f,Grille);
    }
    for(float s:{-1.f,1.f}) vehicleWheels(mesh,quad,s);
    // Chamfered plate surround and mirrors.
    auto part=[&](V center,V size,unsigned finish){
        const V half=size*.5f;
        auto corner=[&](int i,float z){
            const float xs[]={-.83,.83,1,1,.83,-.83,-1,-1};
            const float ys[]={-1,-1,-.57,.57,1,1,.57,-.57};
            return center+half*V{xs[i],ys[i],z};
        };
        for(int i=0;i<8;i++){
            int j=(i+1)%8;
            panel(corner(i,-1),corner(j,-1),corner(i,1),corner(j,1),finish);
        }
        for(float z:{-1.f,1.f})
            for(int i=1;i<7;i+=2)
                panel(corner(0,z),corner(i,z),corner(i+2,z),corner(i+1,z),finish);
    };
    float tail=-m.tail;
    part(V{0,.486f,tail-.014f},V{.55,.166,.042},Black);
    part(V{0,.49f,tail-.038f},V{.464,.115,.014},Plate);
    for(float s:{-1.f,1.f}){
        part(V{s*.894f,m.belt+.084f,.721f},V{.242,.053,.085},Black);
        part(V{s*1.022f,m.belt+.127f,.698f},V{.219,.104,.165},Roof);
        part(V{s*1.022f,m.belt+.131f,.608f},V{.172,.066,.014},Alloy);
    }
    return mesh;
}

int main() {
    for(int i=0;i<4;i++){
        const auto mesh=build(fleet[i],i);
        uint32_t count=mesh.size();
        if(fwrite(&count,sizeof count,1,stdout)!=1) return 1;
        const auto& m=fleet[i];
        float profile[]={m.width,m.nose,m.tail,m.belt,m.height,m.backGlass,m.roofBack,m.roofFront};
        if(fwrite(profile,sizeof profile,1,stdout)!=1) return 1;
        for (auto v : mesh) {
            float row[] = {v.p.x,v.p.y,v.p.z,v.normal.x,v.normal.y,v.normal.z,float(v.material)};
            if (fwrite(row,sizeof row,1,stdout)!=1) return 1;
        }
    }
}
