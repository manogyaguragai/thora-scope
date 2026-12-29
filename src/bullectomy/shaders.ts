// GLSL for the bullectomy scene. One vertex and one fragment source; a mesh picks its look with defines
// (LUNG, WALL, BULLA, EDGE, STAPLE, BLOOD, INST) and its behaviour with SOFT, DENT, WEDGE, BEAT, STAPLED.
// All variants are compiled during loading. Tissue contact (contain / squeeze / dent) runs in the vertex shader.
import { bull } from './config';

const C = bull.chest;
const K = bull.look;
/** Number as a GLSL float literal (negatives in brackets: `a--b` is a decrement in GLSL). */
const f = (n: number): string => {
  const s = Number.isInteger(n) ? `${n}.` : String(n);
  return n < 0 ? `(${s})` : s;
};

export const VERTEX = `precision highp float;
out vec3 vR,vN,vW;
out vec4 vA;
#ifdef TISSUE
in vec3 pA,pB,nA,nB,rest;
in vec4 aux;
uniform float uMix,uBeat;
uniform vec3 uPull,uMove;
uniform float uFree;
/* contact with the instruments: 0 grasper, 1 stapler */
uniform vec4 uCa[2],uCb[2];
uniform mat4 uTi[2],uTf[2];
uniform vec4 uQa[2],uQb[2],uQc[2];
/* keep the lifted apex inside the chest: it flattens against the wall instead of passing through it */
vec3 contain(vec3 p) {
  float t=clamp((p.x-${f(C.x0)})/${f(C.length)},0.,1.),s=sqrt(max(1.-pow(t,${f(C.taper)}),${f(C.minScale)}));
  vec2 c=vec2(p.y-${f(C.y0)}-${f(C.ySlope)}*t,p.z-${f(C.z0)}+${f(C.zSlope)}*t),q=c/(s*vec2(${f(C.halfY)},${f(C.halfZ)}));
  float r=pow(pow(abs(q.x),${f(C.power)})+pow(abs(q.y),${f(C.power)}),1./${f(C.power)});
  if(r<=.74||q.y<=0.)return p;
  float k=mix(1.,(.74+.165*(1.-exp(-(r-.74)/.165)))/r,smoothstep(0.,.35,q.y));
  return vec3(p.x,p.yz-c+c*k);
}
/* tissue held between two jaws is pressed into the gap between them */
vec3 squeeze(vec3 p,int i) {
  vec4 a=uQa[i],b=uQb[i],w=uQc[i];
  if(b.w<=0.)return p;
  vec3 l=(uTi[i]*vec4(p,1.)).xyz;
  float wt=clamp(w.w-1.,0.,1.),cutm=min(w.w,1.)*(1.-smoothstep(-.0160,-.0114,vR.y)),cutp=min(w.w,1.)*(1.-smoothstep(mix(-.0160,-.0080,wt),mix(-.0114,.0040,wt),vR.y));
#ifdef WEDGE
  float sg=-1.;
#else
  float sg=1.;
#endif
  l.x-=sg*(sg>0.?cutp:cutm)*b.w*.0095*smoothstep(-.012,.002,l.z)*(1.-smoothstep(.085,.11,l.z))*(1.-smoothstep(.005,.021,abs(l.x)));
  float d=max(w.z-l.z,0.),c=b.y+b.z*clamp(l.z,0.,w.z),E=b.x,lo=max(a.x+a.y*d,c-E),hi=min(a.z+a.w*d,c+E);
  if(hi<lo+.0004) {
    float m=.5*(hi+lo);
    lo=m-.0002;
    hi=m+.0002;
  }
  float y=lo+(l.y-c+E)/(2.*E)*(hi-lo),k=b.w*(1.-cutm)*(1.-smoothstep(w.x,w.x+w.y,abs(l.x)))*smoothstep(-w.y*.8,0.,l.z)*(1.-smoothstep(w.z,w.z+.014,l.z))*(1.-smoothstep(E*1.25+.002,E*1.9+.006,abs(l.y-c)));
  l.y=mix(l.y,y,k);
  return(uTf[i]*vec4(l,1.)).xyz;
}
/* an instrument resting on the surface presses a dimple into it */
uniform vec3 uCn[2];
vec3 dent(vec3 p,int i) {
  vec4 a=uCa[i];
  if(a.w<=0.)return p;
  vec3 n=uCn[i],b=uCb[i].xyz,e=b-a.xyz,c=a.xyz+e*clamp(dot(p-a.xyz,e)/dot(e,e),0.,1.),d=c-p;
  float h=dot(d,n),r2=dot(d,d)-h*h;
  if(r2>.0009||h>.03||h<-.020)return p;
  float g=h-a.w+r2/(2.*uCb[i].w);
  const float k=.0013;
  return p-n*k*log(1.+exp(-g/k))*smoothstep(-.020,-.012,h);
}
vec3 shape(vec3 p,vec3 n) {
#ifdef SOFT
  p=mix(p,contain(p),smoothstep(.312,.340,vR.x));
#ifndef BULLA
  p=squeeze(p,0);
  p=squeeze(p,1);
#endif
#endif
#ifdef DENT
  p=dent(p,0);
  p=dent(p,1);
#endif
  return p;
}
#else
in float mid;
flat out int vM;
#endif
void main() {
#ifdef TISSUE
  vec3 O=vec3(.25,0.,1.1);
  vec3 p=mix(pA,pB,uMix)*.24+O,n=normalize(mix(nA,nB,uMix)+1e-4);
  vR=rest*.24+O;
  vA=aux;
#ifdef SOFT
  float w=smoothstep(.288,.350,vR.x);
  w*=w;
  p+=uPull*w*(1.-uFree);
  float tw=w*(1.-uFree);
  p.z+=uPull.y*(p.y+.012)*3.*tw;
#endif
#ifdef WEDGE
  p+=uMove*uFree;
#endif
#ifdef BEAT
  p+=n*uBeat*.0007*(.4+.6*smoothstep(1.12,1.06,p.z));
#endif
#if defined(SOFT)||defined(DENT)
  vec3 q=shape(p,n);
  if(dot(q-p,q-p)>1e-9) {
    vec3 t1=normalize(abs(n.y)<.9?cross(n,vec3(0.,1.,0.)):cross(n,vec3(1.,0.,0.))),t2=cross(n,t1);
    vec3 m=cross(shape(p+t1*.0009,n)-q,shape(p+t2*.0009,n)-q);
    float ml=length(m);
    if(ml>1e-12) {
      m/=ml;
      n=normalize(mix(n,dot(m,n)<0.?-m:m,.9));
    }
  }
  p=q;
#endif
  vN=normalize(mat3(modelMatrix)*n);
  vec4 w4=modelMatrix*vec4(p,1.);
#else
  vR=position;
  vM=int(mid+.5);
  vN=normalize(mat3(modelMatrix)*normal);
  vA=vec4(0.);
  vec4 w4=modelMatrix*vec4(position,1.);
#endif
  vW=w4.xyz;
  gl_Position=projectionMatrix*viewMatrix*w4;
}`;

export const FRAGMENT = `precision highp float;
precision highp sampler3D;
in vec3 vR,vN,vW;
in vec4 vA;
out vec4 o;
uniform sampler3D uN;
uniform vec3 uL,uEye;
uniform float uE,uCutY,uGlow,uGlowOK,uGy0,uGy1,uT,uAl;
uniform vec3 uS0a,uS0b,uS1a,uS1b;
uniform vec2 uSr;
#ifndef TISSUE
flat in int vM;
uniform vec3 uCol[8];
uniform vec2 uRM[8];
#endif
float n1(vec3 p,float s) {
  return texture(uN,p*s*.125).r;
}
float n2(vec3 p,float s) {
  return texture(uN,p*s*.125+.37).g;
}
vec2 vo(vec3 p,float s) {
  return texture(uN,p*s*.125).ba;
}
float sm(float a,float b,float x) {
  return smoothstep(a,b,x);
}
float sd(float a,float b,float x) {
  return 1.-smoothstep(a,b,x);
}
float seg(vec3 p1,vec3 q1,vec3 p2,vec3 q2) {
  vec3 d1=q1-p1,d2=q2-p2,r=p1-p2;
  float a=dot(d1,d1),e=dot(d2,d2),f=dot(d2,r),c=dot(d1,r),b=dot(d1,d2),D=a*e-b*b;
  float s=D>1e-12?clamp((b*f-c*e)/D,0.,.93):0.;
  float t=clamp((b*s+f)/e,0.,1.);
  s=clamp((b*t-c)/a,0.,.93);
  return length((p1+d1*s)-(p2+d2*t));
}
float sg(vec3 p,vec3 a,vec3 b) {
  vec3 e=b-a;
  return length(p-a-e*clamp(dot(p-a,e)/dot(e,e),0.,1.));
}
vec3 bump(vec3 n,float h,float k) {
  vec3 dx=dFdx(vW),dy=dFdy(vW);
  float hx=dFdx(h),hy=dFdy(h);
  vec3 r1=cross(dy,n),r2=cross(n,dx);
  float d=dot(dx,r1);
  vec3 g=sign(d)*(hx*r1+hy*r2);
  float s=max(abs(d),1e-12),l=length(g)*k/s;
  return normalize(n-g*(k/s)/(1.+l)); /* slope limited: steep relief would sparkle */
}
/* Ripples from the noise itself (four taps). Screen-space differences are constant over 2x2 pixels, which shows as
   beaded glints on a wet surface. x = tissue relief, y = fluid film. */
vec2 rippleAt(vec3 p) {
  return texture(uN,p).rg;
}
void ripple(vec3 p,vec3 n,vec2 k,out vec3 n1o,out vec3 n2o) {
  const float e=.012;
  vec2 c=rippleAt(p),x=rippleAt(p+vec3(e,0.,0.))-c,y=rippleAt(p+vec3(0.,e,0.))-c,z=rippleAt(p+vec3(0.,0.,e))-c;
  vec3 a=vec3(x.x,y.x,z.x)/e,b=vec3(x.y,y.y,z.y)/e;
  n1o=normalize(n-k.x*(a-n*dot(a,n)));
  n2o=normalize(n-k.y*(b-n*dot(b,n)));
}
/* v = how much the normal turns within this pixel: wide highlight instead of a row of bright dots */
float ggx(float nh,float r,float v) {
  float a=r*r,a2=min(a*a+v,1.),d=nh*nh*(a2-1.)+1.;
  return a2/(3.1416*d*d);
}
vec3 tone(vec3 x) {
  x*=.92;
  x=max(x-.002,0.);
  vec3 c=(x*(2.3*x+.06))/(x*(2.05*x+.62)+.14);
  float l=dot(c,vec3(.33));
  c=mix(c,vec3(l),.10*sm(.6,1.,l));
  return pow(clamp(c,0.,1.),vec3(1./2.2));
}
void main() {
  vec3 N=normalize(vN),E=normalize(uEye-vW),r=vR,c=vec3(.5);
  if(dot(N,E)<0.)N=-N;
  vec3 gx=dFdx(N),gy=dFdy(N),film=vec3(0.);
  float va=min(${f(K.glintFilter)}*(dot(gx,gx)+dot(gy,gy)),.35);
  float ro=.35,coat=.6,h=0.,bk=0.,al=1.,sss=1.,em=0.,met=0.;
  vec3 ec=vec3(0.);
#ifdef STAPLED
  if(vR.y>uCutY)discard;
#endif
#ifdef LUNG
  vec3 w=r+(texture(uN,r*11.).rgb-.5)*.004;
  float big=n1(r,28.),fine=n1(w,240.);
  c=mix(vec3(.68,.285,.245),vec3(.86,.51,.44),sm(.30,.70,big));
  c=mix(c,vec3(.66,.31,.26),sm(.45,.78,fine)*.30);
  c=mix(c,vec3(.58,.20,.16),sm(.55,.85,n2(r,62.))*.35);
  c=mix(c,vec3(.90,.68,.56),sm(.52,.78,n2(r,33.))*.40);
  float dx=abs(r.x-.331),cy=sd(uCutY-.0025,uCutY,r.y),strip=sd(.0056,.0080,dx)*cy,halo=sd(.006,.016,dx)*cy;
  c=mix(c,vec3(.52,.085,.055),halo*sm(.32,.62,n1(r,120.))*.85);
  vec3 ri=mix(vec3(.40,.085,.055),vec3(.68,.31,.20),sm(.36,.64,n1(r,330.)));
  ri=mix(ri,vec3(.24,.01,.008),sm(.52,.66,n2(r,170.))*.8);
  c=mix(c,ri,strip*.93);
  c=mix(c,vec3(.26,.04,.028),sm(.3,.95,vA.x)*cy*.58);
  float apex=mix(.35,1.,sm(.17,.33,r.x)),cb=sd(.18,.52,vo(w,150.).x)*sm(.46,.66,n2(r,52.))*apex*mix(.35,1.,sm(.32,.62,n1(r,900.)));
  c=mix(c,vec3(.055,.045,.060),cb*mix(.55,1.,fine)*${f(K.carbon)});
  c=mix(c,vec3(.17,.13,.13),sm(.58,.8,n2(r,36.))*apex*.45);
  c=mix(c,vec3(.55,.07,.055),sm(.74,.90,n1(w*vec3(.5,3.,1.),105.))*sm(.45,.7,n2(r,24.))*.55);
  c=mix(c,vec3(.40,.15,.13),sd(0.,.10,vo(w,260.).y)*sm(.4,.65,n1(r,40.))*.16);
  /* lobules: a fine slate net, denser toward the apex; hair-thin vessels under the pleura */
  c=mix(c,vec3(.20,.13,.16),sd(.01,.13,vo(w,135.).y)*sm(.36,.66,n2(r,44.))*mix(.45,1.,apex)*${f(K.lobules)}*(1.-strip));
  vec3 cw=r+(texture(uN,r*14.).rgb-.5)*.010;
  c=mix(c,vec3(.56,.055,.060),sd(0.,.035,vo(cw,72.).y)*sm(.46,.64,n1(r,38.))*${f(K.capillaries)}*(1.-strip));
  ro=mix(.30,.46,fine)-strip*.1;
  coat=${f(K.wet)};
  film=vec3(.60,.33,.30)*${f(K.sheen)};
  float gb=sd(.0012,.0042,dx)*sm(uGy0,uGy0+.003,r.y)*sd(uGy1-.003,uGy1,r.y)*uGlow;
  ec=mix(vec3(.10,.75,.62),vec3(.25,1.,.35),uGlowOK);
  em=gb*(.17+.05*sin(uT*3.));
  c=mix(c,ec,gb*.22);
#endif
#ifdef EDGE
  float f=n1(r,900.);
  c=mix(vec3(.30,.03,.022),vec3(.66,.27,.19),sm(.35,.65,f));
  c=mix(c,vec3(.2,.008,.007),sm(.48,.62,n1(r,260.))*.8);
  ro=.22;
  coat=.9;
#endif
#ifdef WALL
  float rib0=vA.x,med=vA.y;
  /* ribs: the same curve as the relief in the mesh, drawn per pixel so the edges stay soft and clean */
  float g=r.x-.42*(r.y+.018)-.10*(r.z-1.15)+(n1(r,16.)-.5)*.0030,f=fract((g-.012)/.0305),dr=(f-.5)*.0305,tl=clamp((r.x-.245)/.192,0.,1.);
  float wid=.0040+(n2(r,21.)-.5)*.0052,band=sd(wid*.30,wid*1.60,abs(dr))*(1.-med)*(1.-sm(.55,.86,tl));
  /* muscle between the ribs: deep maroon, fibres running with the ribs */
  float fib=n1(vec3(g*3.2,r.y*.55,r.z*.55),260.)*.6+n1(vec3(g*3.,r.y*.8,r.z*.8)+.4,520.)*.4,cloud=n2(r,20.);
  c=mix(vec3(.205,.044,.047),vec3(.350,.098,.085),sm(.25,.75,cloud));
  c*=mix(.86,1.12,sm(.3,.7,fib));
  /* fat over the ribs: ochre, smooth, thinning in places */
  vec3 fat=mix(vec3(.38,.150,.070),vec3(.56,.31,.135),sm(.3,.72,n1(r,58.)));
  c=mix(c,fat,band*mix(.10,.86,sm(.34,.66,n1(r*vec3(1.,.7,.7),24.)*.75+n2(r,70.)*.25)));
  /* vessels under the lower edge of each rib, and a sparse fine network */
  float bun=sd(.0004,.0011,abs(dr+.0072+(n1(r,60.)-.5)*.0016))*(1.-med)*(1.-sm(.7,.95,tl))*sm(.36,.56,n2(r,30.));
  c=mix(c,vec3(.26,.018,.028),bun*.75);
  vec3 wv=r+(texture(uN,r*8.).rgb-.5)*.014;
  float vl=sd(0.,.030,vo(wv,40.).y)*sm(.50,.66,n2(r,46.));
  c=mix(c,vec3(.31,.020,.022),vl*.50);
  /* mediastinal side: smooth fat under shiny pleura, great vessels showing dusky through it */
  vec3 mf=mix(vec3(.30,.095,.070),vec3(.50,.27,.125),sm(.30,.72,n1(r,30.)*.7+n2(r,80.)*.3));
  c=mix(c,mf,med*.92*(1.-sm(.80,.95,tl)));
  c=mix(c,vec3(.20,.080,.125),vA.z*.70);
  /* thin strands of pleura near the inlet */
  float web=sd(0.,.022,vo(vec3(r.x*.5,r.yz)+(texture(uN,r*7.).rgb-.5)*.02,30.).y)*sm(.42,.66,tl)*sd(.88,.97,tl);
  c=mix(c,vec3(.46,.27,.24),web*.45);
  c*=mix(1.,.30,sm(.72,.97,tl));
  ro=.36;
  coat=${f(K.wallGloss)}*sd(.80,.93,tl);
  h=(fib*.10+band*.55+n1(r,70.)*.30+bun*.35)*.0011;
  bk=1.;
#endif
#ifdef BULLA
  float fr=1.-abs(dot(N,E)),rt=sm(.45,1.,vA.x);
  /* thin pearly blister: grey-lavender and milky, the lung showing faintly through it, paler and denser at the rim */
  c=mix(vec3(.43,.37,.42),vec3(.60,.54,.59),sm(.3,.7,n1(r,70.)));
  c=mix(c,vec3(.80,.78,.84),sm(.18,.95,fr)*.90);
  c=mix(c,vec3(.33,.27,.34),sm(.5,.8,n2(r,48.))*.35);
  vec3 wv=r+(texture(uN,r*13.).rgb-.5)*.011;
  c=mix(c,vec3(.42,.07,.08),sd(0.,.030,vo(wv,58.).y)*sm(.44,.60,n2(r,75.))*.65);
  c=mix(c,vec3(.64,.38,.34),rt*.55);
  al=mix(.87,.99,sm(.02,.65,fr));
  al=mix(al,.95,rt*.8);
  ro=.10;
  coat=2.4;
  h=n1(r,120.)*.00016;
  bk=1.;
  /* soft reflections of the wet chest wall */
  vec3 rf=reflect(-E,N);
  ec=mix(vec3(.10,.035,.03),vec3(.62,.50,.48),sm(.35,.95,rf.z)*sm(.2,.8,n2(N*.05+r*.4,40.)));
  em=.10+.35*fr*fr;
  film=mix(vec3(.62,.66,.80),vec3(.86,.74,.78),sm(-.4,.7,N.z))*${f(K.pearl)};
#endif
#ifdef STAPLE
  c=vec3(.62,.62,.64);
  ro=.28;
  met=.8;
  coat=0.;
  sss=0.;
#endif
#ifdef BLOOD
  c=vec3(.22,.004,.004);
  ro=.1;
  coat=1.;
#endif
#ifndef TISSUE
  if(vM==WORD)discard;
  c=uCol[vM];
  ro=uRM[vM].x;
  met=uRM[vM].y;
  coat=.0;
  sss=0.;
#endif
  if(bk>0.)N=bump(N,h,1.);
  vec3 Nw=N;
#ifdef LUNG
  vec3 Ng=N;
  ripple(r*${f(K.rippleScale)},Ng,vec2(${f(K.relief)},${f(K.filmRipple)}),N,Nw);
#endif
  vec3 Lv=uL-vW;
  float d2=dot(Lv,Lv);
  vec3 L=Lv/sqrt(d2);
  float nl=dot(N,L),I=uE/(d2+.0004);
#ifdef WALL
  I*=${f(K.wallLight)};
#endif
#ifdef TISSUE
  vec3 far=vW+normalize(vW-uL)*.0;
  float s0=seg(uL,far,uS0a,uS0b),s1=seg(uL,far,uS1a,uS1b);
  float ct=min(sm(uSr.x*.8,uSr.x*2.6,sg(vW,uS0a,uS0b)),sm(uSr.y*.8,uSr.y*2.0,sg(vW,uS1a,uS1b)));
  I*=mix(.42,1.,ct);
  float sh=min(mix(.22,1.,sm(uSr.x*.75,uSr.x*2.1,s0)),mix(.22,1.,sm(uSr.y*.75,uSr.y*2.1,s1)));
  I*=sh;
#endif
  vec3 df=mix(vec3(max(nl,0.)),clamp((vec3(nl)+vec3(.35,.12,.07))/(1.+vec3(.35,.12,.07)),0.,1.),sss);
  vec3 H=normalize(L+E);
  float nh=max(dot(N,H),0.),vh=max(dot(E,H),0.),F=.04+.96*pow(1.-vh,5.);
  vec3 f0=mix(vec3(.04),c,met);
  vec3 sp=f0*ggx(nh,max(ro,.08),va)*.25*max(nl,0.)+F*coat*ggx(max(dot(Nw,H),0.),.17,va*.6)*.25*max(nl,0.);
  sp=min(sp,vec3(2.2));
  vec3 col=c*(1.-met*.62)*df*I+sp*I;
  if(met>0.) {
    vec3 R=reflect(-E,N);
    float k=sm(-.3,.95,R.z*.55+dot(R,E)*.6);
    col+=c*met*mix(vec3(.05,.016,.013),vec3(.62,.40,.34),k*k)*min(I,1.4)*.55;
  }
  col+=c*vec3(.030,.017,.015);
  float gz=1.-max(dot(Nw,E),0.);
  col+=film*gz*gz*gz*min(I,1.2);
  col+=ec*em;
#ifdef BULLA
  al=min(1.,al+dot(sp,vec3(.33))*I);
#endif
  o=vec4(tone(col),al*uAl);
}`;
