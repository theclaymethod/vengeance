// One shared mesh, facing +Z. Metal varies the roofline and wheelbase per instance.
struct CarVertex {
    V p, normal;
    unsigned material;
};
template<class Quad>
static void vehicleWheels(vector<CarVertex>& mesh, Quad quad, float s) {
    // Bevelled tyres and a recessed alloy face. The door shader cuts the arches.
    for(float z : {-1.43f,1.43f}) {
        for(int j=0;j<24;++j) {
            float a=j*float(M_PI)/12, b=(j+1)*float(M_PI)/12;
            V u={0,cosf(a),sinf(a)}, v={0,cosf(b),sinf(b)}, n={s,0,0};
            V c={0,.344f,z};
            auto band = [&](float x, float r, float X, float R, V na, V nb, V nc, V nd) {
                quad(c+n*x+u*r,c+n*x+v*r,c+n*X+u*R,c+n*X+v*R,na,nb,nc,nd,19);
            };
            band(.70,.344,.914,.344,u,v,u,v);
            band(.914,.344,.947,.301,u,v,n,n);
            band(.947,.301,.953,.221,n,n,n,n);
            V rim=c+n*.953f;
            mesh.insert(mesh.end(),{{rim+u*.221f,n,19},{rim+v*.221f,n,19},{c+n*.942f,n,19}});
        }
    }
}

static vector<CarVertex> vehicleMesh() {
    vector<CarVertex> mesh;
    auto quad = [&](V a, V b, V c, V d, V na, V nb, V nc, V nd, unsigned mat) {
        mesh.insert(mesh.end(), {{a,na,mat},{b,nb,mat},{c,nc,mat},
                                 {c,nc,mat},{b,nb,mat},{d,nd,mat}});
    };
    // Rings follow the rocker, door crease, shoulder, hood and opposite side.
    // Narrow and drop the last few rings to round both bumper corners.
    struct Station { float z, halfWidth, belt; };
    const Station body[] = {{-2.31,.69,.81},{-2.27,.82,.87},{-2.16,.911,.91},
        {-1.86,.94,.925},{-1.44,.952,.935},{-.85,.93,.933},{0,.928,.91},
        {.88,.93,.899},{1.43,.952,.87},{1.84,.925,.825},{2.1,.88,.771},
        {2.24,.785,.706},{2.29,.61,.656}};
    const Station glass[] = {{-1.92,.72,.93},{-1.72,.756,1.04},{-1.04,.754,1.345},
        {-.83,.743,1.41},{-.54,.733,1.449},{-.2,.73,1.452},{.16,.731,1.427},
        {.34,.742,1.374},{1.09,.803,.967},{1.18,.804,.865}};
    auto loft = [&](const auto &stations, bool cabin) {
        for (float s : {-1.f, 1.f}) {
            auto section = [&](Station t) {
                float w = s*t.halfWidth, h = t.belt, z = t.z;
                if (cabin)
                    return array<V,7>{{{.872f*s,.851f,z},{.866f*s,.925f,z},
                        {w,h-.082f,z},{w*.984f,h-.046f,z},{w*.929f,h-.015f,z},
                        {w*.79f,h,z},{0,h+.018f,z}}};
                return array<V,7>{{{.87f*w,.164f,z},{.953f*w,.235f,z},
                    {w,h-.224f,z},{.992f*w,h-.103f,z},{.955f*w,h-.042f,z},
                    {.84f*w,h,z},{0,h+.026f,z}}};
            };
            auto normal = [&](int i, int j) {
                auto here=section(stations[i]);
                V tangent=section(stations[min(i+1,int(size(stations))-1)])[j]
                        -section(stations[max(i-1,0)])[j];
                V across=here[min(j+1,6)]-here[max(j-1,0)];
                return simd_normalize(simd_cross(across,tangent))*s;
            };
            for(int i=1;i<int(size(stations));++i) {
                auto a=section(stations[i-1]), b=section(stations[i]);
                for(int j=0;j<6;++j)
                    quad(a[j],b[j],a[j+1],b[j+1],normal(i-1,j),normal(i,j),
                         normal(i-1,j+1),normal(i,j+1),cabin?18:17);
            }
            if (!cabin) for(int end : {0,int(size(stations))-1}) {
                auto a=section(stations[end]);
                V n={0,0,end?1.f:-1.f};
                for(int j=0;j<5;++j)
                    quad(a[j],V{0,a[j].y,a[j].z},a[j+1],V{0,a[j+1].y,a[j+1].z},n,n,n,n,17);
            }
        }
    };
    loft(body,false);
    loft(glass,true);
    for(float s : {-1.f,1.f}) {
        vehicleWheels(mesh, quad, s);
        V a={s*.83f,1.003f,.641f}, b={s*1.067f,1.087f,.799f};
        for(int axis=0;axis<3;axis++) for(float face : {-1.f,1.f}) {
            V n={0,0,0}; n[axis]=face;
            auto corner=[&](int i,int j) {
                V p=a;
                p[(axis+1)%3]=(i?b:a)[(axis+1)%3];
                p[(axis+2)%3]=(j?b:a)[(axis+2)%3];
                p[axis]=(face>0?b:a)[axis];
                return p;
            };
            quad(corner(0,0),corner(0,1),corner(1,0),corner(1,1),n,n,n,n,17);
        }
    }
    return mesh;
}
