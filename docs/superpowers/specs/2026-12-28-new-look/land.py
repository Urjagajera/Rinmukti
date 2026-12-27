# Our own scene, drawn from scratch in one ink: soft wooded hills, wide calm water, a pale shore with grasses. No real place.
import sys,site; sys.path.append(site.getusersitepackages())
import numpy as np
from PIL import Image,ImageDraw
from scipy import ndimage as nd
W,H=2400,900; INK=np.array([18,60,200.]); PAPER=np.array([252,236,208.]); rng=np.random.default_rng(11)
sm=lambda a,b,x:np.clip((x-a)/(b-a),0,1)**2*(3-2*np.clip((x-a)/(b-a),0,1))
def noise(sx,sy=None,seed=0,shape=(H,W)):
    n=nd.gaussian_filter(np.random.default_rng(seed).standard_normal(shape),(sy or sx,sx),mode='wrap'); return n/n.std()
yy,xx=np.mgrid[0:H,0:W].astype(float); HZ=214
def pen(tone,ang,p,seed,wob=1.6,soft=.2):                                 # lines that thicken as the tone darkens
    n=noise(60,60,seed)*wob; s=(xx*np.sin(ang)+yy*np.cos(ang)+n)/p if np.isscalar(ang) else ang/p
    k=np.abs(s%1-.5)*2; b=noise(5,2,seed+1)*.10; return 1-sm(-soft,soft,k-np.clip(tone+b*(tone>.02),0,1.15))
ink=np.zeros((H,W)); alpha=np.zeros((H,W))
# ---- hills, back to front ----
def ridge(base,amp,rough,seed,env):
    x=np.linspace(0,1,W); r=np.random.default_rng(seed); y=np.zeros(W)
    for o,(f,a) in enumerate([(1.3,1),(2.9,.5),(6.3,.2),(14,.07*rough),(37,.022*rough)]): y+=a*np.sin(2*np.pi*(f*x+r.random())+1.7*np.sin(2*np.pi*(f*.6*x+r.random())))
    return base-amp*env(x)*(.62+.38*y)
layers=[(196,120,.6,3,lambda x:.35+.65*sm(.45,1,x)+.25*sm(.35,0,x),.10),(206,96,1,8,lambda x:.25+.85*np.exp(-((x-.86)/.2)**2)+.6*np.exp(-((x-.10)/.17)**2),.22),(213,52,1.3,21,lambda x:.18+.95*np.exp(-((x-.99)/.17)**2)+.85*np.exp(-((x-.0)/.14)**2)+.25*np.exp(-((x-.55)/.1)**2),.34)]
trees=[]
for q,(b,a,ro,sd,env,dk) in enumerate(layers):
    top=ridge(b,a,ro,sd,env); m=(yy>top[None])&(yy<HZ+2); el=np.clip((yy-top[None])/(HZ-top[None]+1),0,1)
    sl=nd.gaussian_filter1d(np.gradient(nd.gaussian_filter1d(top,14)),10)[None]; fold=noise(46,20,sd+5)*.5+noise(18,9,sd+6)*.28
    lit=np.clip(.5-sl*1.5+fold*.42,0,1); tone=np.clip(dk+.62*(1-lit)*(.55+.2*q)-.12*el,0,.95)
    flow=yy*.86+xx*(.30 if q%2 else -.26)+fold*9+el*10
    I=np.maximum(pen(tone,flow,5.2,sd+9),pen(np.clip(tone-.5,0,1)*1.5,yy*.6-xx*(.62 if q%2 else -.62)+fold*7,5.2,sd+13))
    ink=np.where(m,I*(.62+.19*q),ink); alpha=np.where(m,1,alpha); e=np.abs(yy-top[None])<(.7+.3*q); ink=np.where(e,.75+.12*q,ink); alpha=np.where(e,1,alpha)
    dens=noise(70,1,sd+30,(1,W))[0]
    for _ in range([0,520,980][q]):
        x=rng.integers(0,W); t=rng.random()**.75; y=top[x]+(HZ-top[x])*t
        if dens[x]*.5+rng.standard_normal()*.7<-.35: continue
        trees.append((y,x,(5.5+3.2*q+7.5*t*(q*.6))*rng.uniform(.75,1.35)))
for x in range(-10,W,9): trees.append((HZ-1+rng.random(),x+rng.integers(-5,5),rng.uniform(8,19)*(1+.5*(noise_:=np.sin(x*.0061)+np.sin(x*.0173+2))*.35)))
# ---- trees: little round scribbles, lit from the upper left ----
def sprite(k,tall=False):
    n=128; y,x=np.mgrid[0:n,0:n]/n*2-1; r=np.random.default_rng(100+k); z=np.zeros((n,n)); lit=np.zeros((n,n))
    B=[(0,.28,.62)]+[(r.uniform(-.55,.55),r.uniform(-.5,.35),r.uniform(.25,.42)) for _ in range(9)] if not tall else [(r.uniform(-.06,.06),v,.30*(1-abs(v-.35)*.75)) for v in np.linspace(-.85,.8,9)]
    for cx,cy,R in B:
        d=((x-cx)**2+(y-cy)**2)/R**2; h=np.sqrt(np.clip(1-d,0,1))*R+.02*(1-cy); u=(d<1)&(h>z); L=((x-cx)*-.55+(y-cy)*-.72)/R*.6+np.sqrt(np.clip(1-d,0,1))*.42; lit=np.where(u,L,lit); z=np.where(u,h,z)
    g=nd.gaussian_filter(r.standard_normal((n,n)),2.6); g/=g.std(); a=nd.gaussian_filter((z>0)*1.,1.4); a=np.where(a+g*.09>.5,1.,0); t=np.clip(.62-lit*1.15+.22*sm(.2,.9,y),0,1)
    i=sm(-.35,.35,g*.62-(.5-t)*2.4); ed=a-nd.binary_erosion(a>0,iterations=4); i=np.clip(np.maximum(i,ed*(.55+.45*(x+y>0))),0,1)*a; return i,a
SP=[sprite(k) for k in range(9)]+[sprite(50+k,True) for k in range(3)]
for y,x,s in sorted(trees):
    k=rng.integers(0,9) if rng.random()<.9 else rng.integers(9,12); i,a=SP[k]; w=int(max(5,s*1.15)); h=int(max(5,s*(1.0 if k<9 else 1.9)))
    im=[np.asarray(Image.fromarray((v*255).astype('uint8')).resize((w,h),Image.BOX))/255. for v in(i,a)]; X=int(x-w/2); Y=int(y-h+1)
    x0,x1,y0,y1=max(X,0),min(X+w,W),max(Y,0),min(Y+h,H)
    if x1<=x0 or y1<=y0: continue
    I,A=im[0][y0-Y:y1-Y,x0-X:x1-X],im[1][y0-Y:y1-Y,x0-X:x1-X]; f=.78+.22*min(1,s/12); ink[y0:y1,x0:x1]=ink[y0:y1,x0:x1]*(1-A)+I*f; alpha[y0:y1,x0:x1]=np.maximum(alpha[y0:y1,x0:x1],A)
# ---- water: almost plain ink, with a few thin lines of light ----
shore=lambda x:(.835-.10*np.exp(-(x/.23)**2)+.045*np.sin(3.1*x+.4)-.075*sm(.72,1.02,x))*H
sh=shore(xx/W); d=(yy-HZ)/(H*.6); wat=yy>=HZ
gl=noise(26,.9,61)*(1-sm(0,.18,d))+noise(60,1.5,62)*sm(0,.18,d); th=1.15+1.0*sm(0,.45,d)+.5*sm(.4,.8,d)
w_=1-.92*sm(th,th+.55,gl); w_=np.where(yy<HZ+3,.25,w_); near=sm(26,0,sh-yy); surf=.85*near*sm(-.3,.6,noise(40,1.2,63)); ink=np.where(wat,w_,ink); alpha=np.where(wat,1,alpha)
back=(ink.copy(),alpha.copy())
# ---- pale shore ----
land=yy>sh; dd=yy-sh; g=np.zeros((H,W))
for o,t in((5,1.6),(15,1.1),(29,.8)): g=np.maximum(g,(np.abs(dd-o-noise(50,50,70+int(o))*2.4)<t)*(noise(30,3,80+int(o))>-.5)*.9)
dots=rng.random((H,W))<.0016+.004*sm(40,190,dd); g=np.maximum(g,nd.gaussian_filter(dots*1.,.75)*4.2*.8)
ink=np.where(land,np.clip(g,0,1),1-surf); alpha=np.where(land,1,np.clip(surf*1.2,0,1)*(yy>HZ+60))
# ---- grasses and leaves in the two near corners ----
S=2; im=Image.new('L',(W*S,H*S),0); al=Image.new('L',(W*S,H*S),0); D,E=ImageDraw.Draw(im),ImageDraw.Draw(al)
def blade(x,y,L,lean,wd,leaf,shade):
    t=np.linspace(0,1,9); px=x+lean*L*t**1.8; py=y-L*t+.22*L*abs(lean)*t**2; w=wd*(1-t**1.6)+.4; nx=np.r_[px-w,(px+w)[::-1]]*S; ny=np.r_[py,py[::-1]]*S; P=list(zip(nx,ny))
    E.polygon(P,fill=255); D.polygon(P,fill=int(255*shade)); D.line(P[:9],fill=255,width=2); D.line(P[9:],fill=255,width=2)
    if leaf:
        for q in range(2,9):
            for sgn in(-1,1):
                l=L*.17*(1.25-t[q]*.8); a=np.arctan2(py[q]-py[q-1],px[q]-px[q-1])+sgn*.85; X,Y=px[q],py[q]; ex,ey=X+l*np.cos(a),Y+l*np.sin(a); ox,oy=-np.sin(a)*l*.24,np.cos(a)*l*.24
                P=[(X*S,Y*S),((X+(ex-X)*.45+ox)*S,(Y+(ey-Y)*.45+oy)*S),(ex*S,ey*S),((X+(ex-X)*.45-ox)*S,(Y+(ey-Y)*.45-oy)*S)]; E.polygon(P,fill=255); D.polygon(P,fill=int(255*(shade if sgn>0 else 0))); D.line(P+[P[0]],fill=255,width=2)
def clump(cx,wd,hi,n,seed):
    r=np.random.default_rng(seed); L=[]
    for _ in range(n):
        u=r.standard_normal()*.5; x=cx+u*wd; top=hi*np.exp(-u*u*1.6); L.append((r.random()**.8,x,top))
    for v,x,top in sorted(L): blade(x,H+34-(1-v)*top*.62,(.34+.35*r.random())*top+22,r.normal(0,.34),r.uniform(1.3,3.2),r.random()<.42,1. if r.random()<.55 else 0.)
clump(120,430,250,760,5); clump(2330,400,215,620,6); clump(1010,210,64,150,7); clump(1650,230,52,130,8)
dn=lambda a:np.asarray(a.resize((W,H),Image.LANCZOS))/255.; I,A=dn(im),dn(al); ink=ink*(1-A)+I; alpha=np.maximum(alpha,A)
def save(i,a,f):
    i=np.clip(i,0,1)[...,None]; Image.fromarray(np.dstack([PAPER*(1-i)+INK*i,np.clip(a,0,1)*255]).clip(0,255).astype('uint8'),'RGBA').save(sys.argv[1]+f,quality=84,method=4,alpha_quality=90)
save(*back,'/back.webp'); c=int(H*.66); save(ink[c:],alpha[c:],'/front.webp')
