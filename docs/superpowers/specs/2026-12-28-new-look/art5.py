# Makes the pen art: the 1834 Surat print in one ink, plus our own bridge and truck in the same line style.
import sys,site; sys.path.append(site.getusersitepackages())
import numpy as np
from PIL import Image,ImageDraw
from scipy import ndimage as nd
INK=np.array([18,60,200.]);PAPER=np.array([252,236,208.]);NEW=np.array([191,48,12.])
OUT=sys.argv[1]; Z=3
sm=lambda a,b,x:np.clip((x-a)/(b-a),0,1)**2*(3-2*np.clip((x-a)/(b-a),0,1))
def save(name,ink,alpha,col=INK,q=82):
    rgb=PAPER*(1-ink[...,None])+col*ink[...,None]
    Image.fromarray(np.dstack([rgb,alpha*255]).clip(0,255).astype('uint8'),'RGBA').save(f'{OUT}/{name}.webp',quality=q,method=4,alpha_quality=90)
PART=sys.argv[3]
# ---- Surat ----
if PART=='surat':
  X0,X1,Y0,Y1=80,1086,350,692
  src=np.asarray(Image.open(sys.argv[2]).convert('L').crop((X0,Y0,X1,Y1)).resize(((X1-X0)*Z,(Y1-Y0)*Z),Image.LANCZOS)).astype(float)
  W_=src.shape[1]
  white=nd.gaussian_filter(nd.maximum_filter(nd.gaussian_filter(src,2),60),40)
  def patch(x0,x1,y0,y1,dx):                                       # cover a mark on the old print with nearby water, soft at the edges
      A,B,C,D=[int(v*Z) for v in(x0-X0,x1-X0,y0-Y0,y1-Y0)]; B=min(B,W_); k=np.zeros((D-C,B-A)); e=4*Z; k[e:-e,e:(None if B==W_ else -e)]=1; k=nd.gaussian_filter(k,e/2,mode='nearest'); S=int(dx*Z); src[C:D,A:B]=src[C:D,A:B]*(1-k)+src[C:D,A+S:B+S]*k
  patch(1028,1086,456,512,-56); patch(938,980,444,464,44); patch(452,486,434,456,-60); patch(618,652,440,472,60); patch(212,240,418,440,40)
  d=1-src/white; loc=nd.gaussian_filter(d,7)                      # ink density, and the average around it
  H,W=src.shape; yy,xx=np.mgrid[0:H,0:W]; river=sm(66*Z,84*Z,yy)*(1-sm(200*Z,235*Z,yy))
  ink=sm(-.09,.10,(d-loc)*1.15+(loc-.33)*.62+river*.085)                      # crisp lines that keep the light and dark areas
  SK=[(74,378),(78,376),(79,362),(80,354),(82,351),(84,354),(85,362),(83,364),(83,376),(98,375),(99,380),(112,380),(118,376),(133,378),(135,381),(148,378),(153,380),(154,369),(164,369),(165,365),(177,365),(177,376),(192,375),(197,373),(204,376),(205,373),(222,376),(230,379),(236,376),(245,372),(262,377),(280,374),(296,377),(304,373),(320,376),(322,379),(330,374),(345,369),(355,372),(368,372),(371,375),(381,373),(384,377),(388,373),(395,372),(405,379),(414,388),(419,397),(428,395),(430,390),(443,386),(449,378),(452,372),(455,366),(461,366),(462,371),(475,371),(477,375),(486,375),(487,380),(496,380),(497,372),(517,371),(518,380),(527,383),(540,386),(541,374),(544,368),(561,368),(562,374),(568,377),(586,377),(598,370),(605,365),(620,364),(626,371),(632,369),(646,370),(646,392),(652,389),(663,390),(665,384),(670,380),(680,380),(688,390),(698,384),(703,384),(711,386),(718,379),(725,373),(732,374),(735,379),(747,382),(760,380),(765,384),(780,380),(782,374),(790,371),(799,373),(802,385),(811,391),(812,384),(818,380),(833,379),(842,386),(855,383),(859.5,383),(860,368),(856,365),(857,358),(863,354),(871,357),(873,366),(864,365),(862,370),(861.5,384),(878,385),(880,379),(885,369),(882,364),(884,358),(891,355),(898,358),(900,367),(897,371),(889,366),(886,371),(881,385),(898,384),(903,381),(920,380),(935,379),(945,376),(955,375),(963,372),(968,379),(979,377),(992,377),(994,372),(1002,369),(1013,372),(1014,377),(1026,372),(1037,378),(1052,376),(1060,375),(1070,381),(1083,381),(1090,384)]
  m=Image.new('L',(W,H),0); ImageDraw.Draw(m).polygon([((x-X0)*Z,(y-Y0)*Z) for x,y in SK]+[(W+9,H+9),(-9,H+9)],fill=255)
  alpha=nd.gaussian_filter(np.asarray(m)/255.,1.1)
  f=2400/W; big=lambda a:np.asarray(Image.fromarray((a*255).astype('uint8')).resize((2400,round(H*f)),Image.LANCZOS))/255.
  save('surat',big(ink),big(alpha)); print('surat',2400,round(H*f))
# ---- pen tools: every surface is a tone, drawn as lines that get thicker where it is darker ----
rng=np.random.default_rng(7)
def lines(shape,tone,ang,p=6.6,wob=1.1,seed=0):
    h,w=shape; y,x=np.mgrid[0:h,0:w]; r=np.random.default_rng(seed); n=nd.gaussian_filter(r.standard_normal(shape),26)*26*2.2*wob
    s=(x*np.sin(ang)+y*np.cos(ang)+n)/p; k=np.abs((s%1)-.5)*2; k2=nd.gaussian_filter(r.standard_normal(shape),3)*3*.5
    return 1-sm(-.16,.16,k-np.clip(tone+k2*.16,0,1.2))
# ---- one arch of the bridge ----
TW,TH=288,400; G=2; w,h=TW*G,TH*G; y,x=np.mgrid[0:h,0:w].astype(float); cx=w/2
deck,road,spring,base=60*G,92*G,212*G,318*G; R=112*G
def arch(dx=0,r=R): return ((x-cx-dx)**2/r**2+(y-spring)**2/(r*.92)**2<1)&(y<=spring) | ((abs(x-cx-dx)<r)&(y>spring))
wall=(y>road)&(y<base); op=arch(); back=arch(-26*G); stone=wall&~op; soff=wall&op&~back
ring=wall&~op&arch(0,R+17*G)&(y<=spring+4)
par=(y>deck)&(y<=road)
P=6.6*G/2*1.9
def mk(gone=False,seed=1):
    tone=np.full((h,w),.0)
    e=abs(x-cx)/(w/2)                                              # 0 mid-arch, 1 at the pier
    st=.10+.10*sm(road,base,y)+.05*nd.gaussian_filter(np.random.default_rng(seed).standard_normal((h,w)),18*G)*18*G
    ink=np.zeros((h,w))
    ink=np.where(stone,lines((h,w),st,0,P,1,seed),ink)
    ink=np.where(soff,lines((h,w),.80+.1*sm(spring,base,y),np.pi/2*.0+.0,P*.9,.5,seed+1),ink)
    ink=np.where(ring,0,ink)
    th=np.arctan2(y-spring,(x-cx)); vo=(np.abs(((th/np.pi*17)%1)-.5)*2>.86)&ring; ink=np.where(vo,1,ink)
    # pier: a rounded cutwater, light on the left and dark on the right
    pw=30*G; px=np.minimum(x,w-x); side=np.where(x<w/2,x,x-w); pier=(px<pw)&(y>road+52*G)&(y<base+10*G); t=np.clip((side+pw)/(2*pw),0,1)
    ink=np.where(pier,lines((h,w),.02+.80*sm(.45,1,t),np.pi/2,P*.9,.6,seed+2),ink)
    cap=(px<pw+5*G)&(abs(y-(road+52*G))<5*G); ink=np.where(cap,np.where(abs(y-(road+52*G))>3.2*G,1,.05),ink)
    # stone joints
    for c in range(int(road+20*G),int(base),int(20*G)):
        o=(c//int(20*G)%2)*21*G
        ink=np.where(stone&~ring&~pier&(abs(y-c)<1.0*G),1,ink); ink=np.where(stone&~ring&~pier&(y>c)&(y<c+20*G)&(np.abs((x+o)%(42*G))<1.6*G),1,ink)
    # parapet
    ink=np.where(par,0*ink,ink)
    ink=np.where(par&(y>deck+10*G)&(y<road-7*G)&(((x/(18*G))%1)<.46),lines((h,w),.75,np.pi/2,P*.8,.4,seed+4),ink)
    for c,t_ in((deck,2.2),(deck+9*G,1.4),(road-6*G,1.4),(road,2.4)): ink=np.where(abs(y-c)<t_*G,1,ink)
    solid=(par|(wall&~op)|soff|pier|cap)
    if gone:                                                       # only the two half piers are left, with broken shoulders
        n=np.repeat(np.random.default_rng(5).uniform(-1,1,h//(10*G)+1),10*G)[:h]
        jag=pw+n[:,None]*6*G+np.where(y<road+52*G,(road+52*G-y)*.10,0)-2*G
        solid=solid&(px<np.maximum(jag,np.where(y>road+58*G,pw,8*G))); ink=np.where((px>jag-3*G)&(y<road+52*G),1,ink)
    ed=solid^nd.binary_erosion(solid,iterations=int(2*G),border_value=1); ink=np.where(ed,1,ink)
    # shadow on the water
    sh=(y>base-4*G)&~solid; f_=np.clip(1-(y-base)/(74*G),0,1); far=np.where(gone,(px<pw*1.4),~back|(px<pw*1.5))
    wsh=lines((h,w),.95*f_,0,P*1.1,1.6,seed+5)*far*(y>base-4*G); a=solid.astype(float); a=np.where(sh,wsh*f_**.4,a); ink=np.where(sh,1,ink)
    dn=lambda a:np.asarray(Image.fromarray((np.clip(a,0,1)*255).astype('uint8')).resize((TW,TH),Image.LANCZOS))/255.
    return dn(ink),dn(a)
if PART=='span': i,a=mk(); save('span',i,a,q=88); save('span-new',i,a,NEW,q=88)
if PART=='stump': i2,a2=mk(True); save('stump',i2,a2,q=88)
# ---- the truck, side on, loaded with rolls of cloth ----
if PART!='truck': sys.exit()
S=4; tw,th_=460,270; M=lambda:Image.new('L',(tw*S,th_*S),0)
ink=np.zeros((th_*S,tw*S)); al=np.zeros_like(ink); ys,xs=np.mgrid[0:th_*S,0:tw*S]/S
def shape(draw,tone,ang=0,p=5.2,edge=1.7,seed=0):
    global ink,al
    im=M(); draw(ImageDraw.Draw(im)); k=np.asarray(im)>127
    t=tone(xs,ys) if callable(tone) else np.full(k.shape,float(tone)); L=lines(k.shape,t,ang,p*S/1.6,.6,seed) if np.any(t>0) else 0*ink
    ink=np.where(k,L,ink); al=np.where(k,1,al); e=nd.binary_dilation(k,iterations=int(edge*S/2))&~nd.binary_erosion(k,iterations=int(edge*S/2)); ink=np.where(e,1,ink); al=np.where(e,1,al)
sc=lambda pts:[(a*S,b*S) for a,b in pts]
poly=lambda pts:(lambda d:d.polygon(sc(pts),fill=255)); circ=lambda cx,cy,r:(lambda d:d.ellipse([(cx-r)*S,(cy-r)*S,(cx+r)*S,(cy+r)*S],fill=255)); rr=lambda a,b,c,e,r:(lambda d:d.rounded_rectangle([a*S,b*S,c*S,e*S],r*S,fill=255))
shape(poly([(20,196),(330,196),(330,214),(20,214)]),.8,0)                               # chassis
n=0
for y0,hh,cols in((112,40,(26,86,128,196,246,300)),(70,42,(40,100,168,214,286)),(34,36,(78,128,196,246))):          # stacked boxes
    for X0,X1 in zip(cols,cols[1:]):
        n+=1; shape(poly([(X0,y0),(X1,y0),(X1,y0+hh),(X0,y0+hh)]),lambda x_,y_,X0=X0,X1=X1,y0=y0,hh=hh:.02+.62*sm(X0+(X1-X0)*.45,X1+6,x_)+.12*sm(y0,y0+hh,y_),1.57,4.8,1.9,n)
        mx=(X0+X1)/2; ink=np.where((abs(xs-mx)<3.4)&(ys>y0+1)&(ys<y0+13),np.where(abs(xs-mx)>2.3,1,0),ink)
shape(poly([(16,150),(312,150),(312,196),(16,196)]),lambda x_,y_:.18+.3*sm(168,196,y_),0,4.6,2)  # truck bed
for bx in range(16,312,37): shape(poly([(bx,150),(bx+4,150),(bx+4,196),(bx,196)]),.0,0,5,1.1)
for bx in range(26,300,37): shape(poly([(bx+8,173),(bx+13,163),(bx+18,173),(bx+13,183)]),.95,0,4,1.0)
shape(poly([(316,78),(322,60),(334,48),(384,46),(392,52),(394,60),(398,112),(436,124),(446,140),(448,200),(316,200)]),lambda x_,y_:.08+.5*sm(120,200,y_)+.35*sm(400,448,x_)*0,0,5,2.2)  # cab and nose
shape(poly([(312,44),(318,26),(388,24),(400,36),(402,47),(312,50)]),lambda x_,y_:.65-.4*sm(30,48,y_),1.57,4.4,1.8)   # painted crown over the cab
for q in range(5): shape(circ(326+q*16,37,4.4),.0,0,5,1.2)
shape(poly([(334,70),(362,68),(362,108),(334,108)]),.92,.7,4,1.8); shape(poly([(368,68),(386,67),(391,108),(368,108)]),.78,.7,4,1.8)   # windows
shape(poly([(330,64),(364,64),(364,196),(330,196)]) if False else poly([(351,124),(361,124),(361,128),(351,128)]),1,0,4,1)
ink=np.where((np.abs(xs-365)<.9)&(ys>66)&(ys<196)&(al>0),1,ink); ink=np.where((np.abs(ys-118)<.9)&(xs>318)&(xs<398),1,ink)
shape(circ(436,148,8),.0,0,5,2.2); shape(rr(428,186,458,200,3),.35,0,4.4,1.8)              # headlamp, bumper
for i_ in range(5): ink=np.where((np.abs(ys-(160+i_*5))<.8)&(xs>420)&(xs<446),1,ink)
for wx in(74,124,402):                                                                     # wheels
    shape(circ(wx,214,31),.0,0,5,1.5) if False else None
    shape(circ(wx,218,28),1.0,0,4,1.5); shape(circ(wx,218,16),lambda x_,y_,wx=wx:.1+.5*sm(-6,12,(x_-wx)*.4+(y_-218)*.8),.6,4,1.4); shape(circ(wx,218,5),.95,0,4,1)
rope=np.zeros_like(ink,bool)
for a_ in(112,212):
    im=M(); ImageDraw.Draw(im).line(sc([(a_,152),(a_,33)]),fill=255,width=int(2.2*S)); k=(np.asarray(im)>127)&(al>0); ink=np.where(nd.binary_dilation(k,iterations=4),0,ink); ink=np.where(k,1,ink)
dn=lambda a:np.asarray(Image.fromarray((np.clip(a,0,1)*255).astype('uint8')).resize((tw,th_),Image.LANCZOS))/255.
halo=nd.binary_dilation(al>0,iterations=int(2.6*S)); ink=np.where(al>0,ink,0)   # a thin pale edge, so the wheels read against the water
save('truck',dn(ink),dn(halo*1.),q=90)
