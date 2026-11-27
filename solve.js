// Faster exact drop-in for makefun-diff 1.0.0: identical output, typed-array Myers with integer-interned lines.
const KEEP='=',DELETE='-',INSERT='+',CONTEXT=3,FORMAT='makefun-diff/1';

// Split into lines without copying newline bytes; newline presence tracked separately.
function tokenize(text){
  const parts=text.split('\n');
  if(parts[parts.length-1]==='')parts.pop();
  return parts;
}

function intern(parts,nlFlags,map){
  const ids=new Array(parts.length);
  for(let i=0;i<parts.length;i++){
    const key=parts[i];
    let base=map.get(key);
    if(base===undefined){base=map.size;map.set(key,base);}
    ids[i]=base*2+nlFlags[i];
  }
  return ids;
}

function editRuns(aid,bid){
  const aLen=aid.length,bLen=bid.length;
  if(aLen===0&&bLen===0)return[];
  if(aLen===0)return[{kind:INSERT,count:bLen}];
  if(bLen===0)return[{kind:DELETE,count:aLen}];
  const maxEdit=aLen+bLen;
  const store=[];
  let x0=-1,y0=-1;
  while(x0+1<aLen&&y0+1<bLen&&aid[x0+1]===bid[y0+1]){x0++;y0++;}
  const d0=new Int32Array(1);d0[0]=x0;store.push(d0);
  if(x0+1>=aLen&&y0+1>=bLen)return[{kind:KEEP,count:x0+1}];
  let finalD=-1,finalK=0;
  const NEG=-1073741824;
  outer:
  for(let d=1;d<=maxEdit;d++){
    const width=2*d+1;
    const cur=new Int32Array(width);
    const prev=store[d-1];
    const pw=width-2;
    for(let k=-d;k<=d;k+=2){
      const iRem=k+d-2,iAdd=k+d;
      const rem=(iRem>=0&&iRem<pw)?prev[iRem]:NEG;
      const add=(iAdd>=0&&iAdd<pw)?prev[iAdd]:NEG;
      // sentinel NEG fails both liveness checks: NEG+1<aLen false-guard via NEG marker
      const canRemove=rem>NEG/2&&rem+1<aLen;
      const canAdd=add>NEG/2&&add-k<bLen;
      if(!canRemove&&!canAdd){cur[k+d]=NEG;continue;}
      const byDel=canRemove?rem+1:-2147483647;
      const byIns=canAdd?add:-2147483647;
      let x;
      if(byDel>=byIns)x=rem+1;else x=add;
      let y=x-k;
      while(x+1<aLen&&y+1<bLen&&aid[x+1]===bid[y+1]){x++;y++;}
      cur[k+d]=x;
      if(x+1>=aLen&&y+1>=bLen){finalD=d;finalK=k;store.push(cur);break outer;}
    }
    if(finalD<0)store.push(cur);
  }
  if(finalD<0)throw new Error('search ended without reaching both ends');
  const rev=[];
  let d=finalD,k=finalK;
  let x=store[d][k+d];
  while(d>0){
    const prev=store[d-1];
    const pw=2*d-1;
    const iRem=k+d-2,iAdd=k+d;
    const rem=(iRem>=0&&iRem<pw)?prev[iRem]:-1073741824;
    const add=(iAdd>=0&&iAdd<pw)?prev[iAdd]:-1073741824;
    const canRemove=rem>-536870912&&rem+1<aLen;
    const canAdd=add>-536870912&&add-k<bLen;
    const byDel=canRemove?rem+1:-2147483647;
    const byIns=canAdd?add:-2147483647;
    let preX,op,pk;
    if(byDel>=byIns){op=DELETE;preX=rem+1;pk=k-1;}else{op=INSERT;preX=add;pk=k+1;}
    const snakeLen=x-preX;
    if(snakeLen>0)rev.push({kind:KEEP,count:snakeLen});
    rev.push({kind:op,count:1});
    x=store[d-1][pk+(d-1)];
    k=pk;d--;
  }
  if(x>=0)rev.push({kind:KEEP,count:x+1});
  const runs=[];
  for(let i=rev.length-1;i>=0;i--){
    const r=rev[i];const last=runs[runs.length-1];
    if(last&&last.kind===r.kind)last.count+=r.count;else runs.push({kind:r.kind,count:r.count});
  }
  return runs;
}

export function diffPatch(input){
  const a=tokenize(input.old),b=tokenize(input.new);
  const n=a.length,m=b.length;
  const anl=new Uint8Array(n).fill(1),bnl=new Uint8Array(m).fill(1);
  if(!input.old.endsWith('\n')&&n>0)anl[n-1]=0;
  if(!input.new.endsWith('\n')&&m>0)bnl[m-1]=0;
  const map=new Map();
  const aid=intern(a,anl,map),bid=intern(b,bnl,map);
  let prefix=0;
  while(prefix<n&&prefix<m&&aid[prefix]===bid[prefix])prefix++;
  let suffix=0;
  while(suffix<n-prefix&&suffix<m-prefix&&aid[n-1-suffix]===bid[m-1-suffix])suffix++;
  const runs=[];
  if(prefix>0)runs.push({kind:KEEP,count:prefix});
  const asub=aid.slice(prefix,n-suffix),bsub=bid.slice(prefix,m-suffix);
  runs.push(...editRuns(asub,bsub));
  if(suffix>0)runs.push({kind:KEEP,count:suffix});

  const changes=[];let o=0,p=0,deleted=0,inserted=0;
  for(const r of runs){
    if(r.kind===KEEP){o+=r.count;p+=r.count;continue;}
    let c=changes[changes.length-1];
    if(c===undefined||c.o+c.dels!==o||c.p+c.ins!==p){c={o,p,dels:0,ins:0};changes.push(c);}
    if(r.kind===DELETE){c.dels+=r.count;o+=r.count;deleted+=r.count;}
    else{c.ins+=r.count;p+=r.count;inserted+=r.count;}
  }
  const hunks=[];
  for(const c of changes){
    const h=hunks[hunks.length-1];
    const prev=h?h[h.length-1]:undefined;
    if(prev!==undefined&&c.o-(prev.o+prev.dels)<=2*CONTEXT)h.push(c);
    else hunks.push([c]);
  }
  const parts=[FORMAT+' old='+n+' new='+m+' hunks='+hunks.length+' deleted='+deleted+' inserted='+inserted+'\n'];
  const wr=(op,arr,nlarr,idx)=>{
    if(nlarr[idx])return op+arr[idx]+'\n';
    return op+arr[idx]+'\n%\n';
  };
  for(const h of hunks){
    const first=h[0],last=h[h.length-1];
    const oldStart=Math.max(0,first.o-CONTEXT);
    const newStart=first.p-(first.o-oldStart);
    const after=Math.min(CONTEXT,n-(last.o+last.dels));
    const oldEnd=last.o+last.dels+after;
    const newEnd=last.p+last.ins+after;
    parts.push('@ '+(oldStart+1)+' '+(oldEnd-oldStart)+' '+(newStart+1)+' '+(newEnd-newStart)+'\n');
    let at=oldStart;
    for(const c of h){
      for(;at<c.o;at++)parts.push(wr(KEEP,a,anl,at));
      for(let i2=0;i2<c.dels;i2++)parts.push(wr(DELETE,a,anl,c.o+i2));
      for(let i3=0;i3<c.ins;i3++)parts.push(wr(INSERT,b,bnl,c.p+i3));
      at=c.o+c.dels;
    }
    for(;at<oldEnd;at++)parts.push(wr(KEEP,a,anl,at));
  }
  return parts.join('');
}

export function run(input){return diffPatch(input);}
