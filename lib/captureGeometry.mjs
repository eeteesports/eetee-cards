import sharp from 'sharp'

// The mounted iPad records a portrait footprint on a textured mat. Fit each
// physical edge separately so convergence isn't confused with camera roll.
function edge(pixels,w,h,vertical,far) {
  const length=vertical?h:w, depth=vertical?w:h
  const stride=vertical?3:w*3, step=vertical?w*3:3
  const first=Math.floor(length*.23),last=length-first
  const lo=Math.floor(depth*.07),hi=Math.ceil(depth*.235)
  const scores=new Float32Array(length*depth)
  for(let u=first;u<last;u++){
    for(let v=lo;v<hi;v++){
      const axis=far?depth-1-v:v, i=u*step+axis*stride
      let diff=0
      for(let k=i;k<i+3;k++) diff+=Math.abs(pixels[k+stride]-pixels[k-stride])
      scores[u*depth+v]=Math.min(diff/3,65)
    }
  }
  let best={score:0}
  const peaks=[]
  for(let delta=-40;delta<=40;delta++){
    const slope=delta/length
    const sums=new Float32Array(hi)
    for(let u=first;u<last;u+=2){
      const offset=Math.round((u-length/2)*slope)
      for(let v=lo+10;v<hi-10;v++) sums[v]+=scores[u*depth+v+offset]
    }
    for(let v=lo+10;v<hi-10;v++){
      const score=sums[v]*2/(last-first)
      if(!peaks[v]||score>peaks[v].score)peaks[v]={score,v,slope}
    }
  }
  const baseline=peaks.filter(Boolean).map(p=>p.score).slice(0,15).sort((a,b)=>a-b)[7]
  best=peaks.find((p,i)=>p&&p.score>Math.max(13,baseline*1.8)&&p.score>=peaks[i-1]?.score&&!peaks.slice(i+1,i+9).some(q=>q.score>p.score*1.15))
  if(!best)return null
  let n=0,sx=0,sy=0,sxx=0,sxy=0
  for(let u=first;u<last;u++){
    const x=u-length/2, mid=Math.round(best.v+best.slope*x)
    let a=0,b=0
    for(let v=mid-2;v<=mid+2;v++){
      const weight=scores[u*depth+v]**2
      a+=weight*v;b+=weight
    }
    if(b<300)continue
    const y=a/b
    n++;sx+=x;sy+=y;sxx+=x*x;sxy+=x*y
  }
  if(n<.45*(last-first))return null
  const slope=(sxy*n-sx*sy)/(sxx*n-sx*sx)
  const base=(sy-slope*sx)/n-slope*length/2
  return {a:far?-slope:slope,b:far?depth-1-base:base,score:best.score}
}
export async function measureCard(source){
  const {data,info}=await sharp(source).rotate().removeAlpha().toColourspace('srgb')
    .resize({width:600,height:800,fit:'inside',withoutEnlargement:true}).blur(1).raw().toBuffer({resolveWithObject:true})
  const {width:w,height:h}=info
  if(w<500||Math.abs(w/h-.75)>.02)return null
  const edges=[edge(data,w,h,true,false),edge(data,w,h,true,true),edge(data,w,h,false,false),edge(data,w,h,false,true)]
  if(edges.some(e=>!e))return null
  const [l,r,t,b]=edges
  function meet(v,u){
    const x=(v.b+v.a*u.b)/(1-u.a*v.a)
    return [(x+.5)/w,(u.a*x+u.b+.5)/h]
  }
  return {corners:[meet(l,t),meet(r,t),meet(r,b),meet(l,b)],scores:edges.map(e=>Math.round(e.score))}
}

// Map the output square coordinates to the four photographed corners.
// Sample the real surrounding mat too. Never pad with synthetic pixels.
export async function straightenCard(source,corners,turn=0,format='webp'){
  const {data,info}=await sharp(source).rotate().removeAlpha().toColourspace('srgb').raw().toBuffer({resolveWithObject:true})
  const {width:w,height:h}=info
  const [A,B,C,D]=corners.map(([x,y])=>[x*w-.5,y*h-.5])
  const length=(p,q)=>Math.hypot(p[0]-q[0],p[1]-q[1])
  const top=length(A,B),bottom=length(D,C),left=length(A,D),right=length(B,C)
  const cw=Math.round((top+bottom)/2),ch=Math.round((left+right)/2)
  if(Math.abs(cw/ch-5/7)>.018||Math.abs(top-bottom)>cw*.06||Math.abs(left-right)>ch*.06||
    Math.abs(cw/w-.68)>.03||Math.abs(ch/h-.715)>.03)throw Error('Check card boundaries')
  const pad=Math.round(cw*.06),width=cw+2*pad,height=ch+2*pad
  const out=Buffer.alloc(width*height*3)
  const dx=B[0]-C[0],dy=B[1]-C[1],ex=D[0]-C[0],ey=D[1]-C[1]
  const sx=A[0]-B[0]+C[0]-D[0],sy=A[1]-B[1]+C[1]-D[1]
  const det=dx*ey-dy*ex,g=(sx*ey-sy*ex)/det,k=(dx*sy-dy*sx)/det
  const a=B[0]*(1+g)-A[0],b=D[0]*(1+k)-A[0],c=B[1]*(1+g)-A[1],d=D[1]*(1+k)-A[1]
  let i=0
  for(let y=0;y<height;y++){
    const v=(y-pad+.5)/ch
    for(let x=0;x<width;x++){
      const u=(x-pad+.5)/cw,z=1+g*u+k*v
      const X=(a*u+b*v+A[0])/z,Y=(c*u+d*v+A[1])/z
      if(!(X>=0&&X<w-1&&Y>=0&&Y<h-1))throw Error('Insufficient edge margin')
      const fx=X-Math.floor(X),fy=Y-Math.floor(Y)
      const pos=3*(Math.floor(Y)*w+Math.floor(X))
      for(let j=pos;j<pos+3;j++){
        const next=j+w*3
        out[i++]=Math.round((1-fy)*((1-fx)*data[j]+fx*data[j+3])+fy*((1-fx)*data[next]+fx*data[next+3]))
      }
    }
  }
  const image=sharp(out,{raw:{width,height,channels:3}}).rotate(turn)
  const bytes=await (format==='jpeg'?image.jpeg({quality:94}):image.webp({quality:96})).toBuffer()
  return {bytes,width:turn%180?height:width,height:turn%180?width:height,pad}
}

// Refit all four edges on the encoded listing image, independently of the
// transform. An absent or weak measurement is not a passing measurement.
export async function residualEdges(bytes,pad){
 const {data,info}=await sharp(bytes).blur(1.8).raw().toBuffer({resolveWithObject:true})
 const {width:w,height:h}=info
 const result=[]
 for(let s=0;s<4;s++){
 const depth=s<2?w:h,len=s<2?h:w,vstep=s<2?3:w*3,ustep=s<2?w*3:3
 const points=[]
 for(let u=90;u<len-90;u+=3){
 let best=0,where=null
 for(let v=pad-10;v<=pad+10;v++){
 const i=u*ustep+(s%2?depth-1-v:v)*vstep
 let diff=0
 for(let j=0;j<3;j++)diff+=Math.abs(data[i+j+2*vstep]-data[i+j-2*vstep])
 if(diff>best){best=diff;where=v}
 }
 if(best>55)points.push([u,where])
 }
 let m=0,b=pad,used
 for(const tol of [11,5,3]){
 used=points.filter(([x,y])=>Math.abs(y-(x*m+b))<tol)
 const xbar=used.reduce((a,[x])=>a+x,0)/used.length,ybar=used.reduce((a,[,y])=>a+y,0)/used.length
 m=used.reduce((a,[x,y])=>a+(x-xbar)*(y-ybar),0)/used.reduce((a,[x])=>a+(x-xbar)**2,0)
 b=ybar-m*xbar
 }
 result.push({angle:+(Math.atan(m)*180/Math.PI).toFixed(3),pad:+(b+m*len/2).toFixed(1),support:Math.round(used.length*300/(len-180))})
 }

 return result
}
async function chromeBack(bytes){
 const data=await sharp(bytes).resize(60,80,{fit:'fill'}).removeAlpha().raw().toBuffer()
 const bright=[0,0]
 for(let y=6;y<74;y++)for(let x=5;x<55;x++){
  const i=3*(y*60+x)
  if(Math.min(data[i],data[i+1],data[i+2])>165)bright[+(x>=30)]++
 }
 if(Math.max(...bright)>1350&&Math.abs(bright[0]-bright[1])>190)return bright[0]>bright[1]?270:90
 return null
}
export async function prepareSide(source,side,card){
 const edge=card[side+'TopEdge']
 const turn={top:0,left:90,bottom:180,right:270}[edge]
 const consistent=Number.isInteger(turn)&&turn===card[side+'Rotation']
 const clean=card[side+'Clear']===true&&!/glare|blur|cut off|cropped edge|missing (?:edge|corner)|obscured|unreadable|retake/i.test(card.observedIssue||'')
 const fallback=reason=>({bytes:source,qa:{verified:false,reason}})
 if(card.graded===true||/sleeve|holder|slab/i.test(card.observedIssue||''))return fallback('Check holder edges')
 try{
  const fit=await measureCard(source)
  if(!fit)return fallback('Check crop and tilt')
  let rotation=consistent?turn:0,oriented=consistent,method='printed text'
  // Only the checklist-matched, numbered football design uses this footer.
  if(side==='back'&&card.chromeFootballBase){
   const unturned=await straightenCard(source,fit.corners,0,'jpeg')
   const layout=await chromeBack(unturned.bytes)
   rotation=layout??rotation
   oriented=layout!=null
   method='2026 Chrome Football footer'
  }
  const {bytes,pad}=await straightenCard(source,fit.corners,rotation,'jpeg')
  const edges=await residualEdges(bytes,pad)
  if(edges.some(e=>!Number.isFinite(e.angle)||Math.abs(e.angle)>.18||e.support<55||Math.abs(e.pad-pad)>4))return fallback('Check all four edges')
  return {bytes,qa:{verified:clean&&oriented,method,turn:rotation,margin:pad,corners:fit.corners,edges,
    reason:!oriented?'Check text orientation':!clean?'Check image quality':null}}
 }catch{return fallback('Check card boundaries')}
}
