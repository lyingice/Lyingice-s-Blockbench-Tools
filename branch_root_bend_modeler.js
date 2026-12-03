(() => {
    'use strict';
    const defaults = {
        color: '#8d8d96',
        levels: 3,
        length: 9.5, width: 1.10, thick: .34, tipRatio: 1, steps: 5, branches: 1,
        bend: .6, sweep: .6,
        anchor: [0, 7.95, 3.55], dir: [0, -1, .20]
    };
    const add = (a,b) => a.map((v,i) => v+b[i]);
    const sub = (a,b) => a.map((v,i) => v-b[i]);
    const mul = (a,s) => a.map(v => v*s);
    const dot = (a,b) => a.reduce((n,v,i) => n+v*b[i],0);
    const norm = a => mul(a,1/(Math.hypot(...a)||1));
    const cross = ([x,y,z],[a,b,c]) => [y*c-z*b,z*a-x*c,x*b-y*a];
    const mix = (a,b,t) => a+(b-a)*t;
    const ease = t => t*t*(3-2*t);
    const orthogonal = (v, axis) => sub(v, mul(axis, dot(v, axis)));
    const frameBasis = (vertical, guide=[0,0,1], prevBack=null) => {
        const y = norm(vertical);
        const aligned = orthogonal(guide, y);
        let raw = aligned;
        if (prevBack) {
            const carried = orthogonal(prevBack, y);
            if (Math.hypot(...carried) > 1e-4) {
                raw = Math.hypot(...aligned) > 1e-4 ? add(mul(norm(carried), .72), mul(norm(aligned), .28)) : carried;
            }
        }
        if (Math.hypot(...raw) <= 1e-4) raw = orthogonal(Math.abs(y[2]) > .92 ? [0,1,0] : [0,0,1], y);
        const x = norm(cross(y, raw));
        return [x, y, cross(x, y)];
    };
    function profile(curve,t,edit={}) {
        const w=edit.width??curve.width;
        const th=edit.thick??curve.thick;
        if(curve.radialCap) {
            return [w*mix(.38,.96,ease(t)), th];
        }
        const ratio=edit.tipRatio??curve.tipRatio??1;
        return [w*mix(1,ratio,t), th];
    }
    function sampleCurve(at,minSteps,maxSteps,maxAngle=.28) {
        const dense=64;
        const pts=Array.from({length:dense+1},(_,i)=>at(i/dense));
        const tangents=[];
        const arc=[0], turn=[0];
        for(let i=0;i<dense;i++) {
            const delta=sub(pts[i+1],pts[i]);
            const len=Math.hypot(...delta);
            arc.push(arc[i]+len);
            tangents.push(len>1e-5?mul(delta,1/len):(tangents[i-1]||[0,-1,0]));
        }
        for(let i=0;i<dense;i++) {
            const angle=i===0?0:Math.acos(Math.max(-1,Math.min(1,dot(tangents[i-1],tangents[i]))));
            turn.push(turn[i]+angle);
        }
        const totalLen=arc[dense]||1, totalTurn=turn[dense];
        const count=Math.max(minSteps,Math.min(maxSteps,Math.ceil(totalLen/3.6+totalTurn/maxAngle)));
        const progress=Array.from({length:dense+1},(_,i)=>
            (arc[i]/totalLen)*.40+(totalTurn>1e-4?(turn[i]/totalTurn)*.60:(arc[i]/totalLen)*.60)
        );
        const ts=[0];
        let cursor=0;
        for(let s=1;s<count;s++) {
            const target=s/count;
            while(cursor<dense-1&&progress[cursor+1]<target) cursor++;
            const span=progress[cursor+1]-progress[cursor]||1;
            ts.push((cursor+(target-progress[cursor])/span)/dense);
        }
        ts.push(1);
        return ts;
    }
    function sampleParent(parent, t) {
        const position=Math.max(0,Math.min(1,t))*(parent.points.length-1);
        const index=Math.min(Math.floor(position),parent.pieces.length-1);
        const first=parent.points[index], next=parent.points[index+1];
        const point=add(first,mul(sub(next,first),position-index));
        const piece=parent.pieces[index];
        return {index,point,piece,axes:piece.axes,width:piece.size[0],thick:piece.size[2]};
    }
    function attachedCurve(parent, spec) {
        const {point,piece,axes:[right,up,back],width:pw,thick:pt}=sampleParent(parent,spec.t);
        const latMax=Math.max(0,pw*.5-.06);
        const backMax=Math.max(0,pt*.5-.05);
        const dRight=Math.max(-latMax,Math.min(latMax,spec.side*pw*(spec.lateralFrac||0)));
        const dBack=Math.max(-backMax,Math.min(backMax,spec.backShift||0));
        const anchor=add(point,add(mul(right,dRight),mul(back,dBack)));
        const dirZ=anchor[2]<0?-1:1;
        return {
            id:spec.id, group:parent.group, tone:spec.tone, parentPiece:piece, attachTo:parent.id,
            width:spec.width, thick:spec.thick, minSteps:spec.minSteps||3, maxSteps:spec.maxSteps||5,
            guide:()=>back,
            at(u) {
                const along=mul(up,-spec.length*u);
                const turn=mul(right,spec.swing*u*u*(1.4-.4*u)+(spec.tipHook||0)*ease(Math.max(0,(u-.58)/.42)));
                const push=mul(back,dirZ*Math.abs(spec.lift)*ease(u)*(spec.lift<0?-dirZ:1));
                return add(anchor,add(along,add(turn,push)));
            }
        };
    }
    function branchCurve(parent,{id,t,side}) {
        const {index,point:anchor,piece,axes:[right,up,back],width,thick:thickness}=sampleParent(parent,t);
        let remaining=Math.hypot(...sub(parent.points[index+1],anchor));
        for(let i=index+2;i<parent.points.length;i++) {
            remaining+=Math.hypot(...sub(parent.points[i],parent.points[i-1]));
        }
        const length=Math.max(2.6,Math.min(7,remaining*.78));
        const away=mul(right,side*(width*.72+length*.20));
        const lift=mul(back,(anchor[2]<0?-1:1)*(.42+length*.09));
        return {
            id, group:parent.group, tone:piece.tone, parentId:parent.id, parentPiece:piece,
            width:Math.max(.22,width*.64), thick:Math.max(.18,thickness*.72), minSteps:3, maxSteps:6,
            guide:()=>back,
            at(u) {
                const along=mul(up,-length*u);
                const turn=mul(away,u*u*(1.45-.45*u));
                return add(anchor,add(add(along,turn),mul(lift,ease(u))));
            },
        };
    }
    function familyRoot(paths, id) {
        const byId=new Map(paths.map(path=>[path.id,path]));
        const seen=new Set();
        let cur=byId.get(id);
        while(cur && (cur.parentId||cur.attachTo) && !seen.has(cur.id)) {
            seen.add(cur.id);
            const next=byId.get(cur.parentId||cur.attachTo);
            if(!next) break;
            cur=next;
        }
        return cur ? cur.id : id;
    }
    function familyIds(paths, id) {
        const root=familyRoot(paths,id);
        return new Set(paths.filter(path=>familyRoot(paths,path.id)===root).map(path=>path.id));
    }
    function rootSpec(p) {
        const dir=norm(p.dir||defaults.dir);
        const [right,,back]=frameBasis(mul(dir,-1),p.back||(Math.abs(dir[2])>.92?[0,1,0]:[0,0,1]));
        const len=Math.max(1.5,p.length??defaults.length);
        const width=p.width??defaults.width;
        const thick=p.thick??defaults.thick;
        const tipRatio=p.tipRatio??defaults.tipRatio;
        const steps=Math.max(2,Math.min(10,Math.round(p.steps??defaults.steps)));
        const bend=p.bend??defaults.bend;
        const sweep=p.sweep??defaults.sweep;
        const root={
            id:'MainBranch', group:'BranchRoot', width, thick, tipRatio, tone:1, allowRoot:true,
            minSteps:steps, maxSteps:steps,
            guide:()=>back,
            at:t=>{
                const flow=ease(t);
                const lateral=Math.sin(t*Math.PI*.5)*bend;
                return add(p.anchor||defaults.anchor,add(mul(dir,len*t),add(mul(right,lateral),mul(back,sweep*flow))));
            }
        };
        const subs=[];
        const subDefs=[
            {id:'SubBranch_1',t:.44,side:1,tone:2},
            {id:'SubBranch_2',t:.62,side:-1,tone:0}
        ];
        const count=Math.max(0,Math.min(2,Math.round(p.branches??defaults.branches)));
        for(let i=0;i<count;i++) {
            const def=subDefs[i];
            subs.push({
                id:def.id, attachTo:'MainBranch', t:def.t, side:def.side, lateralFrac:.22, backShift:.05,
                width:Math.max(.26,width*.62), thick:Math.max(.18,thick*.78), tipRatio, tone:def.tone,
                length:Math.max(1.8,len*.44),
                swing:def.side*(.58+.45*Math.abs(bend)),
                lift:.36+.2*Math.abs(sweep),
                tipHook:def.side*.3*bend,
                minSteps:3, maxSteps:5,
            });
        }
        return {root,subs};
    }
    function build(p, edits={}, branches=[]) {
        const boxes=[], paths=[];
        const byId=new Map();
        const box=(center,size,axes,tone,group,path='',uvGroup='',t0=0,t1=1)=>({center,size,axes,tone,group,path,uvGroup:uvGroup||path,t0,t1});
        function buildPieces(curve,ts,at,edit={}) {
            const points=ts.map(at);
            const raw=[];
            let prevBack=null;
            for(let i=0;i<points.length-1;i++) {
                const first=points[i], last=points[i+1], t=(ts[i]+ts[i+1])*.5;
                const [width,depth]=profile(curve,t,edit);
                const length=Math.hypot(...sub(first,last));
                const axes=frameBasis(sub(first,last),curve.guide(t),prevBack);
                prevBack=axes[2];
                raw.push({first,last,width,depth,length,axes,t0:ts[i],t1:ts[i+1]});
            }
            const jointOvl=Array(points.length).fill(curve.parentId||curve.attachTo?.09:.10);
            for(let i=1;i<points.length-1;i++) {
                const a=raw[i-1], b=raw[i];
                const cosA=Math.max(.1,dot(a.axes[1],b.axes[1]));
                const thickBend=Math.atan2(Math.abs(dot(a.axes[2],b.axes[1])),cosA);
                const widthBend=Math.atan2(Math.abs(dot(a.axes[0],b.axes[1])),cosA);
                const w=Math.max(a.width,b.width), d=Math.max(a.depth,b.depth);
                jointOvl[i]=Math.max(.09,d*Math.tan(Math.min(.95,thickBend)*.5)+Math.min(.22,w*Math.tan(Math.min(.48,widthBend)*.5))+.05);
            }
            const pieces=[];
            for(let i=0;i<raw.length;i++) {
                const seg=raw[i];
                const overlap=Math.max(jointOvl[i],jointOvl[i+1]);
                const part=box(mul(add(seg.first,seg.last),.5),[seg.width,seg.length+overlap,seg.depth],seg.axes,curve.tone,curve.group,curve.id,curve.uvGroup||curve.id,seg.t0,seg.t1);
                pieces.push(part);
                boxes.push(part);
            }
            return {points,pieces};
        }
        function addPath(curve) {
            const edit=edits[curve.id]||{};
            const at=t=>add(curve.at(t),add(mul(edit.root||[0,0,0],(1-t)*(1-t)),add(mul(edit.middle||[0,0,0],4*t*(1-t)),mul(edit.tip||[0,0,0],t*t))));
            const ts=sampleCurve(at,curve.minSteps||4,curve.maxSteps||9);
            const {points,pieces}=buildPieces(curve,ts,at,edit);
            const handles=curve.allowRoot?{root:at(0),middle:at(.5),tip:at(1)}:{middle:at(.5),tip:at(1)};
            const path={
                id:curve.id, group:curve.group, parentId:curve.parentId, attachTo:curve.attachTo, parentPiece:curve.parentPiece,
                width:edit.width??curve.width, thick:edit.thick??curve.thick, tipRatio:edit.tipRatio??curve.tipRatio??1,
                baseWidth:curve.width, baseThick:curve.thick,
                points, pieces, handles
            };
            paths.push(path);
            byId.set(path.id,path);
        }
        const spec=rootSpec(p);
        addPath(spec.root);
        for(const subSpec of spec.subs) {
            const parent=byId.get(subSpec.attachTo);
            if(parent) addPath(attachedCurve(parent,subSpec));
        }
        for(const branch of branches) {
            const parent=byId.get(branch.parentId);
            if(parent) addPath(branchCurve(parent,branch));
        }
        const packed=packUV(boxes);
        return {boxes,paths,levels:p.levels??3,atlasSize:packed.atlasSize,uvSig:packed.uvSig};
    }
    function contained(point,box,margin=0) {
        const delta=sub(point,box.center);
        return box.axes.every((axis,i)=>Math.abs(dot(axis,delta))<=box.size[i]/2-margin);
    }
    const allFaces=['north','south','east','west','up','down'];
    const boxFaceOrder=['east','west','up','down','south','north'];
    const texelDensity = 1.25;
    const defaultAtlasSize = [128, 128];
    const toneRecipes = [[0],[-.10,0],[-.13,0,.09]];
    const toneSlot = (tone,levels) => Math.round(tone*(levels-1)/2);
    const clamp = (v,lo,hi) => Math.max(lo,Math.min(hi,v));
    function faceDims(size,face) {
        if(face==='east'||face==='west') return [size[2],size[1]];
        if(face==='up'||face==='down') return [size[0],size[2]];
        return [size[0],size[1]];
    }
    function shelfPackBlocks(blocks,candidates) {
        const sorted=[...blocks].sort((a,b)=>b.bh-a.bh||b.bw-a.bw);
        for(const [W,H] of candidates) {
            let x=1, y=1, rowH=0, ok=true;
            for(const blk of sorted) {
                if(blk.bw+2>W) {ok=false;break;}
                if(x+blk.bw+1>W) {
                    x=1; y+=rowH+1; rowH=0;
                }
                if(y+blk.bh+1>H) {ok=false;break;}
                blk.x=x; blk.y=y;
                x+=blk.bw+1;
                if(blk.bh>rowH) rowH=blk.bh;
            }
            if(ok) return [W,H];
        }
        return [512,512];
    }
    function packUV(boxes) {
        const groups=new Map();
        boxes.forEach((b,idx)=>{
            const key=b.uvGroup||b.path||`__box_${idx}`;
            let list=groups.get(key);
            if(!list) {list=[];groups.set(key,list);}
            list.push(b);
        });
        const blocks=[];
        let gIndex=0;
        for(const [key,list] of groups.entries()) {
            const wArr=list.map(b=>Math.max(1,Math.round(b.size[0]*texelDensity)));
            const tArr=list.map(b=>Math.max(1,Math.round(b.size[2]*texelDensity)));
            const hArr=list.map(b=>Math.max(1,Math.round(b.size[1]*texelDensity)));
            const colW=Math.max(1,...wArr);
            const colT=Math.max(1,...tArr);
            const totalH=hArr.reduce((s,v)=>s+v,0);
            const colsW=colW*2+colT*2+3;
            const capsW=colW*2+1;
            const capsH=tArr.reduce((s,v)=>s+v,0);
            blocks.push({key,gIndex:gIndex++,list,wArr,tArr,hArr,colW,colT,totalH,bw:Math.max(colsW,capsW),bh:totalH+1+capsH,x:0,y:0});
        }
        const [W,H]=shelfPackBlocks(blocks,[[128,128],[256,128],[128,256],[256,256],[512,256],[512,512]]);
        let sig=2166136261;
        const hashValue=n=>{sig=(Math.imul(sig^Math.round(n),16777619))>>>0;};
        for(const blk of blocks) {
            const xS=blk.x, xN=xS+blk.colW+1, xE=xN+blk.colW+1, xW=xE+blk.colT+1;
            const capX0=blk.x, capX1=blk.x+blk.colW+1;
            let sy=blk.y, cy=blk.y+blk.totalH+1;
            for(let i=0;i<blk.list.length;i++) {
                const b=blk.list[i];
                const fw=blk.wArr[i], ft=blk.tArr[i], fh=blk.hArr[i];
                b.uvRects={
                    south:[xS,sy,xS+fw,sy+fh],
                    north:[xN,sy,xN+fw,sy+fh],
                    east:[xE,sy,xE+ft,sy+fh],
                    west:[xW,sy,xW+ft,sy+fh],
                    up:[capX0,cy,capX0+fw,cy+ft],
                    down:[capX1,cy,capX1+fw,cy+ft]
                };
                for(const rect of [b.uvRects.south,b.uvRects.north,b.uvRects.east,b.uvRects.west,b.uvRects.up,b.uvRects.down]) {
                    for(const n of rect) hashValue(n);
                }
                b.uvSeed=blk.gIndex;
                sy+=fh;
                cy+=ft;
            }
        }
        return {atlasSize:[W,H],uvSig:`${W}x${H}:${blocks.length}:${boxes.length}:${sig.toString(36)}`};
    }
    function faceUV(item,face,levels=2) {
        if(item.uvRects?.[face]) return item.uvRects[face];
        const tile=32;
        const left=toneSlot(item.tone??1,levels)*tile;
        const [fw,fh]=faceDims(item.size,face);
        const uw=Math.min(tile-4,Math.max(.5,+(fw*texelDensity).toFixed(2)));
        const vh=Math.min(tile-4,Math.max(.5,+(fh*texelDensity).toFixed(2)));
        return [left+2,2,+(left+2+uw).toFixed(2),+(2+vh).toFixed(2)];
    }
    const strandUV = (item,levels) => faceUV(item,'south',levels);
    function uvOverlapCount(boxes) {
        const rects=[];
        for(const b of boxes) {
            for(const f of allFaces) rects.push(faceUV(b,f,2));
        }
        rects.sort((a,b)=>a[0]-b[0]);
        let overlaps=0;
        for(let i=0;i<rects.length;i++) {
            const a=rects[i];
            for(let j=i+1;j<rects.length;j++) {
                const b=rects[j];
                if(b[0]>=a[2]-1e-4) break;
                if(Math.min(a[3],b[3])-Math.max(a[1],b[1])>1e-4) overlaps++;
            }
        }
        return overlaps;
    }
    function audit(model) {
        let seams=0, intrusions=0, invalidUV=0;
        const [W,H]=model.atlasSize||defaultAtlasSize;
        for(const path of model.paths) {
            if(path.parentPiece && (!contained(path.points[0],path.parentPiece,.035) || !contained(path.points[0],path.pieces[0],.035))) seams++;
            for(let i=1;i<path.points.length-1;i++) {
                const p=path.points[i], a=path.pieces[i-1], b=path.pieces[i];
                if(!contained(p,a,.035)||!contained(p,b,.035)||dot(a.axes[1],b.axes[1])<.42) seams++;
            }
        }
        const outer=model.paths.filter(path=>path.id==='MainBranch'||path.id.startsWith('SubBranch_'));
        for(let i=0;i<outer.length;i++) for(let j=i+1;j<outer.length;j++) {
            const a=outer[i], b=outer[j];
            const collides=(one,other)=>one.points.slice(Math.ceil(one.points.length*.47)).filter(point=>other.pieces.some(piece=>contained(point,piece,.14))).length>=3;
            if(collides(a,b)&&collides(b,a)) intrusions++;
        }
        for(const item of model.boxes) {
            for(const face of allFaces) {
                const uv=faceUV(item,face,model.levels);
                if(uv.some((n,i)=>!Number.isFinite(n)||n<0||n>(i%2?H:W))||uv[2]<=uv[0]||uv[3]<=uv[1]) invalidUV++;
            }
        }
        const uvOverlaps=uvOverlapCount(model.boxes);
        return {seams,intrusions,invalidUV,uvOverlaps};
    }
    function rgbToHsl(r,g,b) {
        r/=255; g/=255; b/=255;
        const mx=Math.max(r,g,b), mn=Math.min(r,g,b);
        let h=0, s=0, l=(mx+mn)/2;
        if(mx!==mn) {
            const d=mx-mn;
            s=l>.5?d/(2-mx-mn):d/(mx+mn);
            if(mx===r) h=(g-b)/d+(g<b?6:0);
            else if(mx===g) h=(b-r)/d+2;
            else h=(r-g)/d+4;
            h/=6;
        }
        return [h,s,l];
    }
    function hslToRgb(h,s,l) {
        h=((h%1)+1)%1;
        s=clamp(s,0,1);
        l=clamp(l,.02,.98);
        if(s===0) {const v=Math.round(l*255); return [v,v,v];}
        const q=l<.5?l*(1+s):l+s-l*s, p=2*l-q;
        const hue2=(t)=>{
            t=((t%1)+1)%1;
            if(t<1/6) return p+(q-p)*6*t;
            if(t<1/2) return q;
            if(t<2/3) return p+(q-p)*(2/3-t)*6;
            return p;
        };
        return [Math.round(hue2(h+1/3)*255),Math.round(hue2(h)*255),Math.round(hue2(h-1/3)*255)];
    }
    function palette(color,levels) {
        const base=color.slice(1).match(/../g).map(hex=>parseInt(hex,16));
        return toneRecipes[levels-1].map(tone=>base.map(channel=>Math.round(tone<0?channel*(1+tone):mix(channel,255,tone))));
    }
    function paintAtlasRGBA(model,color,levels=3) {
        const [W,H]=model.atlasSize||defaultAtlasSize;
        const rgba=new Uint8ClampedArray(W*H*4);
        const base=color.slice(1).match(/../g).map(hex=>parseInt(hex,16));
        const [baseH,baseS,baseL]=rgbToHsl(base[0],base[1],base[2]);
        const hash=(a,b)=>{
            let x=((a*73856093)^(b*19349663))>>>0;
            x=((x>>16)^x)*0x45d9f3b>>>0;
            return (((x>>16)^x)&0xffff)/0xffff;
        };
        const faceShade={south:0,north:-.055,east:-.045,west:-.045,up:.04,down:-.08};
        for(const item of model.boxes) {
            const toneShift=item.tone===0?-.07:(item.tone===2?.04:0);
            for(const face of allFaces) {
                const [u0,v0,u1,v1]=faceUV(item,face,levels);
                const x0=Math.max(0,Math.floor(u0)), x1=Math.min(W,Math.ceil(u1));
                const y0=Math.max(0,Math.floor(v0)), y1=Math.min(H,Math.ceil(v1));
                const wSpan=Math.max(1,x1-x0), hSpan=Math.max(1,y1-y0);
                for(let py=y0;py<y1;py++) {
                    const localV=(py+.5-y0)/hSpan;
                    const vFrac=clamp(mix(item.t0??0,item.t1??1,localV),0,1);
                    for(let px=x0;px<x1;px++) {
                        const colIdx=px-x0;
                        let h=baseH, s=baseS, l=baseL+toneShift+(faceShade[face]||0);
                        const fiber=(hash(item.uvSeed||0,colIdx)-.5)*(levels===1?.04:.085);
                        l+=fiber;
                        if(levels>=2) {
                            const rootDark=vFrac<.24?(1-vFrac/.24)*(levels===2?.10:.14):0;
                            l-=rootDark;
                            if(item.tone===0 || face==='north') {l-=.02; h+=.022;}
                            if(vFrac>.62) {
                                const tip=(vFrac-.62)/.38;
                                l+=tip*(levels>=3?.12:.09);
                                h-=.015*tip;
                            }
                            if(levels>=3) {
                                const ringDist=Math.abs(vFrac-.30);
                                if(ringDist<.13) {
                                    const spec=Math.pow(1-ringDist/.13,1.7);
                                    const mult=(face==='south'||face==='up')?1:(face==='north'?.25:.55);
                                    l+=spec*.16*mult;
                                    s=clamp(s-.08*spec*mult,0,1);
                                }
                                if(wSpan>=3 && (colIdx===0||colIdx===wSpan-1) && (face==='south'||face==='north')) {
                                    l-=.045;
                                }
                            }
                        }
                        const [r,g,b]=hslToRgb(h,s,l);
                        const idx=(py*W+px)*4;
                        rgba[idx]=r; rgba[idx+1]=g; rgba[idx+2]=b; rgba[idx+3]=255;
                    }
                }
            }
        }
        return {rgba,width:W,height:H};
    }
    function toBedrockGeometry(model,params={}) {
        const offset=params.offset||[0,16,0];
        const [W,H]=model.atlasSize||defaultAtlasSize;
        const id=params.identifier||'geometry.branch_root_bend';
        const rootName='BranchRoot';
        const bones=[];
        const byGroup=new Map();
        const ensureBone=(name,parent,pivot)=>{
            let bone=byGroup.get(name);
            if(!bone) {
                bone={name,parent,pivot:pivot.map(n=>+n.toFixed(4)),cubes:[]};
                byGroup.set(name,bone);
                bones.push(bone);
            }
            return bone;
        };
        ensureBone(rootName,params.attachParent||'Head',[0,offset[1],offset[2]]);
        const pathMap=new Map(model.paths.filter(path=>path.parentId||path.attachTo).map(path=>[path.id,path]));
        const radToDeg=r=>+(r*180/Math.PI).toFixed(4);
        const rotVec=item=>{
            const m=item.axes;
            const m11=m[0][0],m12=m[1][0],m13=m[2][0];
            const m22=m[1][1],m23=m[2][1];
            const m32=m[1][2],m33=m[2][2];
            const sy=clamp(m13,-1,1);
            const ry=Math.asin(sy);
            let rx=0,rz=0;
            if(Math.abs(sy)<.9999999) {
                rx=Math.atan2(-m23,m33);
                rz=Math.atan2(-m12,m11);
            } else {
                rx=Math.atan2(m32,m22);
            }
            return [-radToDeg(rx),-radToDeg(ry),radToDeg(rz)];
        };
        for(const item of model.boxes) {
            const branch=pathMap.get(item.path);
            const bName=branch?.id??item.group;
            if(!byGroup.has(bName)) {
                let parent=rootName;
                if(branch) {
                    const parentKey=branch.parentId||branch.attachTo;
                    parent=pathMap.get(parentKey)?.id??rootName;
                }
                const piv=branch?add(branch.points[0],offset):offset;
                ensureBone(bName,parent,[-piv[0],piv[1],piv[2]]);
            }
            const c=add(item.center,offset), half=mul(item.size,.5);
            const uv={};
            for(const f of allFaces) {
                const [u0,v0,u1,v1]=faceUV(item,f,model.levels);
                uv[f]={uv:[+u0.toFixed(2),+v0.toFixed(2)],uv_size:[+(u1-u0).toFixed(2),+(v1-v0).toFixed(2)]};
            }
            byGroup.get(bName).cubes.push({
                origin:[-(c[0]+half[0]),c[1]-half[1],c[2]-half[2]].map(n=>+n.toFixed(4)),
                size:item.size.map(n=>+n.toFixed(4)),
                pivot:[-c[0],c[1],c[2]].map(n=>+n.toFixed(4)),
                rotation:rotVec(item),
                uv
            });
        }
        return {
            format_version:'1.12.0',
            'minecraft:geometry':[{
                description:{identifier:id,texture_width:W,texture_height:H,visible_bounds_width:3,visible_bounds_height:3.5,visible_bounds_offset:[0,1.5,0]},
                bones
            }]
        };
    }
    if(typeof BBPlugin==='undefined'&&typeof Plugin==='undefined') {
        if(typeof module!=='undefined') module.exports={defaults,build,packUV,audit,palette,strandUV,faceUV,uvOverlapCount,paintAtlasRGBA,toBedrockGeometry,atlasSize:defaultAtlasSize,texelDensity,familyRoot,familyIds};
        return;
    }
    const host=typeof BBPlugin!=='undefined'?BBPlugin:Plugin;
    const faces=allFaces;
    function paintAtlas(model,color,levels) {
        const {rgba,width,height}=paintAtlasRGBA(model,color,levels);
        const bitmap=document.createElement('canvas');
        bitmap.width=width; bitmap.height=height;
        const context=bitmap.getContext('2d');
        const img=context.createImageData(width,height);
        img.data.set(rgba);
        context.putImageData(img,0,0);
        return bitmap;
    }
    const vector = a=>new THREE.Vector3().fromArray(a);
    const rotation = item=>new THREE.Matrix4().makeBasis(...item.axes.map(vector));
    function previewMaterial(map,offset,focusActive=1) {
        return new THREE.ShaderMaterial({
            uniforms:{ atlas:{value:map}, lightPosition:{value:vector(add(offset,[-13,22,17]))}, focusActive:{value:focusActive} },
            vertexShader:`
                attribute float highlight;
                varying vec2 atlasUV;
                varying vec3 surfacePosition;
                varying vec3 surfaceNormal;
                varying float vHighlight;
                void main() {
                    atlasUV = uv;
                    vHighlight = highlight;
                    surfacePosition = (modelMatrix * vec4(position, 1.0)).xyz;
                    surfaceNormal = mat3(modelMatrix) * normal;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }`,
            fragmentShader:`
                uniform sampler2D atlas;
                uniform vec3 lightPosition;
                uniform float focusActive;
                varying vec2 atlasUV;
                varying vec3 surfacePosition;
                varying vec3 surfaceNormal;
                varying float vHighlight;
                void main() {
                    vec3 toLight = lightPosition - surfacePosition;
                    float diffuse = max(0.0, dot(normalize(surfaceNormal), normalize(toLight)));
                    float intensity = 0.72 + 1.06 * diffuse / (1.0 + dot(toLight, toLight) / 520.0);
                    vec4 albedo = texture2D(atlas, atlasUV);
                    vec3 lit = albedo.rgb * pow(intensity, 1.0 / 2.2);
                    if (focusActive > 0.5) {
                        if (vHighlight > 0.75) {
                            lit = mix(lit * 1.14, vec3(1.0, 0.94, 0.72), 0.16);
                        } else if (vHighlight > 0.25) {
                            lit = mix(lit * 1.06, vec3(0.66, 0.95, 1.0), 0.10);
                        } else {
                            lit *= 0.62;
                        }
                    }
                    gl_FragColor = vec4(lit, albedo.a);
                }`,
        });
    }
    function extractCubeAnchor(cube, offset) {
        if(!cube?.mesh) return null;
        cube.mesh.updateMatrixWorld(true);
        const m=cube.mesh.matrixWorld;
        const size=[Math.abs(cube.to[0]-cube.from[0]),Math.abs(cube.to[1]-cube.from[1]),Math.abs(cube.to[2]-cube.from[2])];
        const localMid=[(cube.from[0]+cube.to[0])*.5-cube.origin[0],(cube.from[1]+cube.to[1])*.5-cube.origin[1],(cube.from[2]+cube.to[2])*.5-cube.origin[2]];
        const wCenter=new THREE.Vector3(...localMid).applyMatrix4(m).toArray();
        const basis=new THREE.Matrix4().extractRotation(m);
        const wAxes=[0,1,2].map(i=>new THREE.Vector3(i===0?1:0,i===1?1:0,i===2?1:0).applyMatrix4(basis).normalize().toArray());
        let dirIdx=1;
        if(size[1]<Math.max(size[0],size[2])*.72) {
            dirIdx=size[0]>=size[2]?0:2;
        }
        const headCenter=add(offset,[0,10.35,.15]);
        let dir=wAxes[dirIdx];
        if(Math.abs(dir[1])>=.22) {
            if(dir[1]>0) dir=mul(dir,-1);
        } else {
            const plus=sub(add(wCenter,mul(dir,size[dirIdx]*.5)),headCenter);
            const minus=sub(sub(wCenter,mul(dir,size[dirIdx]*.5)),headCenter);
            if(dot(minus,minus)>dot(plus,plus)) dir=mul(dir,-1);
        }
        const other=[0,1,2].filter(i=>i!==dirIdx);
        const [iW,iT]=size[other[0]]>=size[other[1]]?[other[0],other[1]]:[other[1],other[0]];
        let back=wAxes[iT];
        if(dot(back,sub(wCenter,headCenter))<0) back=mul(back,-1);
        const inset=Math.min(.18,size[dirIdx]*.22);
        const worldAnchor=add(wCenter,mul(dir,Math.max(0,size[dirIdx]*.5-inset)));
        const anchor=sub(worldAnchor,offset);
        return {
            anchor, dir, back,
            width:Math.max(.25,Math.min(3.2,+size[iW].toFixed(2))),
            thick:Math.max(.14,Math.min(.8,+size[iT].toFixed(2))),
            cube
        };
    }
    let actions=[], session, mcpQueueEntry=null;
    const mcpDisposers=[];
    function dispose(scene) {
        scene.removeFromParent();
        scene.traverse(node=>{node.geometry?.dispose();node.material?.dispose();});
    }
    function close() {
        if(!session) return;
        const old=session;
        session=null;
        if(old.drag) endDrag(old);
        old.pendingPick=null;
        old.panel.remove();
        dispose(old.overlay);
        old.previewMap?.dispose();
        for(const canvas of old.canvases) {
            canvas.removeEventListener('pointerdown',old.start,true);
            canvas.removeEventListener('pointerleave',old.hidePick);
        }
        for(const event of ['pointermove','pointerup','pointercancel','blur']) window.removeEventListener(event,old.pointer,true);
        Blockbench.removeListener('select_project',old.projectChanged);
        Blockbench.removeListener('close_project',close);
    }
    function endDrag(s) {
        s.drag.view.controls.enabled=s.drag.controlsEnabled;
        s.drag=null;
    }
    const pathLabel=id=>id==='MainBranch'?'主枝':id.startsWith('SubBranch_')?`子枝 ${id.split('_')[1]}`:id.startsWith('Branch_')?`分叉 ${id.split('_')[1]}`:id;
    function syncStrands(s) {
        const paths=s.model.paths;
        s.selectedPath=paths.find(path=>path.id===s.selected) ?? paths[0];
        s.selected=s.selectedPath.id;
        const fam=familyIds(paths,s.selected);
        const label=path=>{
            const tag=fam.has(path.id)&&path.id!==s.selected?'★ ':'';
            const parentKey=path.parentId||path.attachTo;
            if(parentKey) return `${tag}  └ ${pathLabel(path.id)} · ${pathLabel(parentKey)}`;
            return `${tag}${pathLabel(path.id)}`;
        };
        const options=Array.from(s.strand.options);
        const labels=paths.map(label);
        if(options.length!==paths.length || paths.some((path,i)=>path.id!==options[i].value || labels[i]!==options[i].text)) {
            s.strand.replaceChildren(...paths.map((path,i)=>new Option(labels[i],path.id)));
        }
        s.strand.value=s.selected;
        s.removeBranch.disabled=!s.selectedPath.parentId;
        if(s.strandSliders) {
            const sp=s.selectedPath;
            const set=(k,v)=>{s.strandSliders[k].input.value=String(+v.toFixed(2));s.strandSliders[k].output.value=String(+v.toFixed(2));};
            set('width',sp.width);
            set('thick',sp.thick);
            set('tipRatio',sp.tipRatio??1);
        }
    }
    function setBranchMode(s,active) {
        s.branchMode=active;
        s.addBranch.textContent=active?'取消选点':'选点加分支';
        s.addBranch.setAttribute('aria-pressed',String(active));
        s.hint.textContent=active
            ? '将鼠标移到枝干折线上，出现粉点后单击确定分叉位置。'
            : '视口单击枝干可高亮整个分枝树；显示控制点后拖动绿/青/橙点调整弯曲与走向。';
        s.hidePick();
    }
    function rebuild(s) {
        s.model=build(s.params,s.edits,s.branches);
        syncStrands(s);
        while(s.overlay.children.length) dispose(s.overlay.children[0]);
        s.pickMarker=null;
        const [atlasW,atlasH]=s.model.atlasSize||defaultAtlasSize;
        const positions=[], normals=[], uvs=[], highlights=[];
        const indexed=new THREE.BoxGeometry();
        const template=indexed.toNonIndexed();
        indexed.dispose();
        const {position,normal,uv}=template.attributes;
        const local=new THREE.Vector3();
        const famSet=familyIds(s.model.paths,s.selected);
        for(const item of s.model.boxes) {
            const orientation=rotation(item);
            const center=vector(add(item.center,s.offset));
            const size=vector(item.size);
            const rects=boxFaceOrder.map(face=>faceUV(item,face,s.model.levels));
            const hl=item.path===s.selected ? 1.0 : (famSet.has(item.path) ? 0.5 : 0.0);
            for(let i=0;i<position.count;i++) {
                const [u0,v0,u1,v1]=rects[(i/6)|0];
                positions.push(...local.fromBufferAttribute(position,i).multiply(size).applyMatrix4(orientation).add(center).toArray());
                normals.push(...local.fromBufferAttribute(normal,i).transformDirection(orientation).toArray());
                uvs.push(mix(u0,u1,uv.getX(i))/atlasW,1-mix(v0,v1,1-uv.getY(i))/atlasH);
                highlights.push(hl);
            }
        }
        template.dispose();
        const geometry=new THREE.BufferGeometry();
        geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
        geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
        geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
        geometry.setAttribute('highlight',new THREE.Float32BufferAttribute(highlights,1));
        const atlasKey=`${s.params.color}:${s.model.levels}:${s.model.uvSig}`;
        if(s.atlasKey!==atlasKey) {
            s.previewMap?.dispose();
            s.previewMap=new THREE.CanvasTexture(paintAtlas(s.model,s.params.color,s.model.levels));
            s.previewMap.magFilter=THREE.NearestFilter;
            s.previewMap.minFilter=THREE.NearestFilter;
            s.previewMap.generateMipmaps=false;
            s.atlasKey=atlasKey;
        }
        const focusActive=s.highlightFamily?.checked!==false ? 1.0 : 0.0;
        const preview=new THREE.Mesh(geometry,previewMaterial(s.previewMap,s.offset,focusActive));
        s.previewMesh=preview;
        s.overlay.add(preview);
        s.handles=[];
        if(s.showControls.checked) {
            for(const fpath of s.model.paths) {
                if(fpath.id!==s.selected && famSet.has(fpath.id)) {
                    const fg=new THREE.BufferGeometry().setFromPoints(fpath.points.map(p=>vector(add(p,s.offset))));
                    const fl=new THREE.Line(fg,new THREE.LineBasicMaterial({color:0x66c7c2,transparent:true,opacity:.55,depthTest:false}));
                    fl.renderOrder=99;
                    s.overlay.add(fl);
                }
            }
            const path=s.scope==='tree'
                ? (s.model.paths.find(candidate=>candidate.id===familyRoot(s.model.paths,s.selected)) ?? s.selectedPath)
                : s.selectedPath;
            const lineGeo=new THREE.BufferGeometry().setFromPoints(path.points.map(p=>vector(add(p,s.offset))));
            const line=new THREE.Line(lineGeo,new THREE.LineBasicMaterial({color:0xb5f3ef,depthTest:false}));
            line.renderOrder=100;
            s.overlay.add(line);
            if(s.branchMode) {
                s.pickMarker=new THREE.Mesh(new THREE.SphereGeometry(.19,14,10),new THREE.MeshBasicMaterial({color:0xff91cb,depthTest:false}));
                s.pickMarker.renderOrder=102;
                s.pickMarker.visible=false;
                s.overlay.add(s.pickMarker);
            } else {
                for(const [kind,pos] of Object.entries(path.handles)) {
                    const color=kind==='tip'?0xffc476:(kind==='root'?0x7cf59a:0x88f5eb);
                    const handle=new THREE.Mesh(new THREE.SphereGeometry(.33,14,10),new THREE.MeshBasicMaterial({color,depthTest:false}));
                    handle.position.fromArray(add(pos,s.offset));
                    handle.renderOrder=101;
                    handle.userData.kind=kind;
                    s.handles.push(handle);
                    s.overlay.add(handle);
                }
            }
        }
        const result=audit(s.model);
        s.status.textContent=`${s.model.paths.length} 枝 · ${s.model.boxes.length} 块 | ${atlasW}×${atlasH} | 接缝 ${result.seams} · 重叠 ${result.uvOverlaps} · UV错 ${result.invalidUV}`;
        s.status.title='每根枝条分段独立占岛，绝不重叠；如需精修可在 UV 编辑器单独调整。';
    }
    function insert(s) {
        if(Project!==s.project || !Modes.edit || !Format.optional_box_uv || !Format.rotate_cubes || !Format.bone_rig) {
            Blockbench.showQuickMessage('请在原 Bedrock 项目的编辑模式中应用。',2200);
            return false;
        }
        const [atlasW,atlasH]=s.model.atlasSize||defaultAtlasSize;
        const srcCube=s.params.sourceCube && Cube.all.includes(s.params.sourceCube) ? s.params.sourceCube : null;
        const texFaces=srcCube ? Object.values(srcCube.faces||{}).filter(face=>face?.uv?.length===4 && face.getTexture?.()) : [];
        const reuseTex=texFaces.length ? texFaces[0].getTexture() : null;
        const bitmap=reuseTex ? null : paintAtlas(s.model,s.params.color,s.model.levels);
        const setProjSize=!reuseTex && !Format.per_texture_uv_size && Texture.all.length===0;
        const nativeW=setProjSize ? atlasW : (Project.texture_width||16);
        const nativeH=setProjSize ? atlasH : (Project.texture_height||16);
        const texture=reuseTex || new Texture({name:`Branch_${s.model.paths.length}x${s.model.boxes.length}.png`}).fromDataURL(bitmap.toDataURL());
        if(!reuseTex) {
            texture.uv_width=atlasW;
            texture.uv_height=atlasH;
        }
        const elements=[],groups=[],textures=[];
        const aspects={elements,groups,textures,selection:true};
        if(setProjSize) aspects.uv_mode=true;
        Undo.initEdit(aspects);
        try {
            if(setProjSize) {
                Project.texture_width=atlasW;
                Project.texture_height=atlasH;
            }
            if(!reuseTex) {
                texture.add(false);
                texture.select();
                textures.push(texture);
            }
            const attachParent=(srcCube?.parent instanceof Group && Group.all.includes(srcCube.parent)) ? srcCube.parent : null;
            const usedNames=new Set(Group.all.map(group=>group.name));
            const uniqueName=name=>{
                let out=name, i=1;
                while(usedNames.has(out)) out=`${name}.${String(i++).padStart(3,'0')}`;
                usedNames.add(out);
                return out;
            };
            const root=new Group({name:uniqueName('BranchRoot'),origin:s.offset});
            if(attachParent) root.addTo(attachParent);
            root.init();
            groups.push(root);
            const pathGroups=new Map([['MainBranch',root]]);
            for(const path of s.model.paths) {
                if(path.id==='MainBranch') continue;
                const parentKey=path.parentId||path.attachTo;
                const parent=pathGroups.get(parentKey)||root;
                const group=new Group({name:uniqueName(path.id),origin:add(path.points[0],s.offset)}).addTo(parent).init();
                pathGroups.set(path.id,group);
                groups.push(group);
            }
            const counts=new Map();
            const mapUV=rect=>Format.per_texture_uv_size ? rect.slice() : rect.map((n,i)=>n*(i%2?nativeH/atlasH:nativeW/atlasW));
            for(const item of s.model.boxes) {
                const group=pathGroups.get(item.path)||root;
                const center=add(item.center,s.offset), half=mul(item.size,.5);
                const euler=new THREE.Euler().setFromRotationMatrix(rotation(item),Format.euler_order||'XYZ');
                const faceData={};
                for(const face of faces) {
                    if(reuseTex) {
                        const direct=srcCube.faces?.[face];
                        const usable=direct?.uv?.length===4 && direct.getTexture?.() ? direct : texFaces[0];
                        faceData[face]={uv:usable.uv.slice(),texture:(usable.getTexture?.()||reuseTex).uuid};
                    } else {
                        faceData[face]={uv:mapUV(faceUV(item,face,s.model.levels)),texture:texture.uuid};
                    }
                }
                const index=(counts.get(item.path)||0)+1;
                counts.set(item.path,index);
                const cube=new Cube({name:`${item.path}_${index}`,box_uv:false,autouv:0,origin:center,from:sub(center,half),to:add(center,half),rotation:[euler.x,euler.y,euler.z].map(v=>THREE.MathUtils.radToDeg(v)),faces:faceData}).addTo(group).init();
                elements.push(cube);
            }
            Undo.finishEdit('生成分叉枝干',aspects);
            if(!reuseTex) {
                Canvas.updateAllUVs?.();
                Canvas.updatePixelGrid?.();
            }
        } catch(error) {
            Undo.cancelEdit(true);
            throw error;
        }
        close();
        Canvas.updateAll();
        Blockbench.showQuickMessage(`已生成 ${elements.length} 个方块（${reuseTex?'沿用原方块贴图':`${atlasW}×${atlasH} 独立 UV`}），可一次撤销。`,2400);
        return true;
    }
    function generateBranch(options={}) {
        if(!Project || !Modes.edit || !Format.optional_box_uv || !Format.rotate_cubes || !Format.bone_rig) {
            return {ok:false,error:'当前不是可写的 Bedrock 实体工程编辑模式。'};
        }
        const params={...defaults};
        let sourceCube=null;
        if(options.source) {
            sourceCube=Cube.all.find(cube=>cube.uuid===options.source || cube.name===options.source) ?? null;
            if(!sourceCube) return {ok:false,error:`找不到名为“${options.source}”的方块。`};
            const info=extractCubeAnchor(sourceCube,[0,16,0]);
            if(!info) return {ok:false,error:'该方块没有可用网格，无法推算起笔位置。'};
            Object.assign(params,{anchor:info.anchor,dir:info.dir,back:info.back,width:info.width,thick:info.thick,sourceCube});
        } else {
            if(Array.isArray(options.anchor) && options.anchor.length===3 && options.anchor.every(Number.isFinite)) {
                params.anchor=sub(options.anchor.map(Number),[0,16,0]);
            }
            if(Array.isArray(options.direction) && options.direction.length===3 && options.direction.every(Number.isFinite)) {
                params.dir=norm(options.direction.map(Number));
            }
        }
        const numeric={length:[2,20],width:[.25,3.2],thick:[.14,.8],tipRatio:[.35,1.6],steps:[2,10],branches:[0,2],bend:[-3,3],sweep:[-2,3],levels:[1,3]};
        for(const [key,[lo,hi]] of Object.entries(numeric)) {
            const value=options[key];
            if(Number.isFinite(value)) {
                const rounded=key==='steps'||key==='branches'||key==='levels' ? Math.round(value) : value;
                params[key]=Math.max(lo,Math.min(hi,rounded));
            }
        }
        if(typeof options.color==='string' && /^#[0-9a-fA-F]{6}$/.test(options.color)) params.color=options.color;
        const forks=Array.isArray(options.forks) ? options.forks.slice(0,12) : [];
        const branches=[];
        const expected=new Set(['MainBranch']);
        if((params.branches??0)>=1) expected.add('SubBranch_1');
        if((params.branches??0)>=2) expected.add('SubBranch_2');
        for(let i=0;i<forks.length;i++) {
            const fork=forks[i]||{};
            const id=`Branch_${i+1}`;
            const parent=expected.has(fork.parent)?fork.parent:'MainBranch';
            branches.push({id,parentId:parent,t:clamp(Number.isFinite(fork.t)?fork.t:.5,0,1),side:fork.side===-1?-1:1});
            expected.add(id);
        }
        const model=build(params,{},branches);
        const auditResult=audit(model);
        const willReuse=Boolean(sourceCube && Object.values(sourceCube.faces||{}).some(face=>face?.uv?.length===4 && face.getTexture?.()));
        const result={
            ok:false,
            boxes:model.boxes.length,
            paths:model.paths.map(path=>path.id),
            forks:branches.map(branch=>({id:branch.id,parent:branch.parentId,t:branch.t,side:branch.side})),
            atlas:model.atlasSize,
            audit:auditResult,
            source:sourceCube?{name:sourceCube.name,uuid:sourceCube.uuid}:null,
            reusedTexture:willReuse,
            anchorWorld:add(params.anchor,[0,16,0]),
            direction:params.dir
        };
        result.ok=insert({project:Project,params,model,offset:[0,16,0]});
        if(!result.ok) result.error='插入被取消，请检查工程格式（需要 Bedrock 实体编辑模式）。';
        return result;
    }
    function quickFromSelection(overrides={}) {
        const cube=Cube.selected?.[0];
        if(!cube) {
            Blockbench.showQuickMessage('请先选中一个方块作为起笔位置。',2400);
            return false;
        }
        const result=generateBranch({...overrides,source:cube.uuid});
        if(!result.ok && result.error) Blockbench.showQuickMessage(result.error,2600);
        return result.ok;
    }
    function open() {
        close();
        const s={
            project:Project,
            params:{...defaults},
            edits:{}, branches:[], nextBranch:1, selected:'MainBranch', scope:'branch',
            overlay:new THREE.Group(), offset:[0,16,0],
        };
        session=s;
        Canvas.scene.add(s.overlay);
        const panel=document.createElement('section');
        s.panel=panel;
        Object.assign(panel.style,{
            position:'fixed',inset:'74px 16px auto auto',width:'324px',maxWidth:'calc(100vw - 32px)',
            maxHeight:'calc(100vh - 96px)',display:'flex',flexDirection:'column',boxSizing:'border-box',
            zIndex:'29',background:'var(--color-ui)',color:'var(--color-text)',
            border:'1px solid var(--color-border)',borderRadius:'6px',boxShadow:'0 8px 24px #0006'
        });
        document.body.append(panel);
        const header=document.createElement('div');
        Object.assign(header.style,{flex:'0 0 auto',padding:'11px 14px 8px',borderBottom:'1px solid var(--color-border)'});
        const heading=document.createElement('strong'); heading.textContent='枝根弯曲建模器';
        const subtitle=document.createElement('div');
        subtitle.textContent='分支根 · 弯曲延展 · 通用枝干建模';
        Object.assign(subtitle.style,{fontSize:'11px',opacity:'.68',marginTop:'3px'});
        header.append(heading,subtitle); panel.append(header);
        const body=document.createElement('div');
        Object.assign(body.style,{flex:'1 1 auto',overflowY:'auto',overflowX:'hidden',padding:'8px 14px'});
        panel.append(body);
        const footer=document.createElement('div');
        Object.assign(footer.style,{flex:'0 0 auto',padding:'9px 14px 11px',borderTop:'1px solid var(--color-border)',background:'var(--color-ui)'});
        panel.append(footer);

        const row=(text,element,parent=body)=>{
            const label=document.createElement('label');
            label.textContent=text;
            Object.assign(label.style,{display:'grid',gridTemplateColumns:'minmax(0, 1fr) 148px',alignItems:'center',gap:'8px',margin:'6px 0'});
            label.append(element); parent.append(label); return {label,element};
        };
        const rowEl=(text,element,parent=body)=>row(text,element,parent).element;
        const select=options=>{
            const input=document.createElement('select');
            input.style.width='148px';
            for(const [key,label] of options) input.add(new Option(label,key));
            return input;
        };
        const button=(text,callback,parent=body)=>{
            const item=document.createElement('button'); item.type='button'; item.textContent=text; item.onclick=callback; parent.append(item); return item;
        };
        const makeSlider=(parent,labelText,min,max,step,val,onInput)=>{
            const wrap=document.createElement('span'); wrap.style.display='flex';
            const input=document.createElement('input'); const output=document.createElement('output');
            Object.assign(input,{type:'range',min,max,step,value:val}); input.style.width='108px';
            output.value=input.value; output.style.width='38px'; wrap.append(input,output);
            const r=row(labelText,wrap,parent);
            input.oninput=()=>{const v=Number(input.value);output.value=String(v);onInput(v);};
            return {input,output,row:r.label};
        };
        const sectionTitle=text=>{
            const div=document.createElement('div');
            div.textContent=text;
            Object.assign(div.style,{marginTop:'10px',paddingTop:'6px',borderTop:'1px dashed var(--color-border)',fontWeight:'600',fontSize:'12px'});
            body.append(div);
            return div;
        };
        const syncSlider=(key,v)=>{
            const slider=sliders[key];
            if(!slider) return;
            slider.input.value=String(+v.toFixed(2));
            slider.output.value=slider.input.value;
        };

        const tint=document.createElement('input'); tint.type='color'; tint.value=s.params.color; rowEl('基础色',tint);
        tint.oninput=()=>{s.params.color=tint.value;rebuild(s);};
        const levels=rowEl('表面质感',select([['1','1 档极简'],['2','2 档分层'],['3','3 档渐变高光']]));
        levels.value=String(s.params.levels);
        levels.onchange=()=>{s.params.levels=Number(levels.value);rebuild(s);};

        const sliders={};
        for(const [key,label,min,max,step] of [
            ['length','长度',2,20,.25],
            ['steps','主枝分段',2,10,1],
            ['branches','初始分叉',0,2,1],
            ['bend','侧弯',-3,3,.05],
            ['sweep','后掠',-2,3,.05],
            ['width','枝干宽度',.25,3.2,.02],
            ['thick','枝干厚度',.14,.8,.02],
            ['tipRatio','末端收细',.35,1.6,.05]
        ]) {
            sliders[key]=makeSlider(body,label,min,max,step,s.params[key],v=>{s.params[key]=v;rebuild(s);});
        }

        const anchorRow=document.createElement('div');
        Object.assign(anchorRow.style,{display:'flex',gap:'4px',margin:'8px 0'});
        body.append(anchorRow);
        button('从选中方块起笔',()=>{
            const cube=Cube.selected?.[0];
            if(!cube) {
                Blockbench.showQuickMessage('请先在场景或大纲选中一个方块。',2400);
                return;
            }
            const info=extractCubeAnchor(cube,s.offset);
            if(!info) return;
            Object.assign(s.params,{anchor:info.anchor,dir:info.dir,back:info.back,width:info.width,thick:info.thick,sourceCube:info.cube});
            syncSlider('width',info.width);
            syncSlider('thick',info.thick);
            if(s.edits['MainBranch']) delete s.edits['MainBranch'].root;
            s.selected='MainBranch';
            rebuild(s);
            Blockbench.showQuickMessage(`已从「${cube.name}」末端起笔（宽 ${info.width} · 厚 ${info.thick}）`,2200);
        },anchorRow);
        button('重置起点',()=>{
            Object.assign(s.params,{anchor:[...defaults.anchor],dir:[...defaults.dir],width:defaults.width,thick:defaults.thick});
            delete s.params.back;
            delete s.params.sourceCube;
            syncSlider('width',defaults.width);
            syncSlider('thick',defaults.thick);
            if(s.edits['MainBranch']) delete s.edits['MainBranch'].root;
            rebuild(s);
        },anchorRow);

        s.highlightFamily=document.createElement('input'); s.highlightFamily.type='checkbox'; s.highlightFamily.checked=true;
        rowEl('高亮所选枝系',s.highlightFamily);
        s.highlightFamily.onchange=()=>rebuild(s);

        s.showControls=document.createElement('input'); s.showControls.type='checkbox'; s.showControls.checked=true;
        rowEl('显示控制点',s.showControls);
        s.showControls.onchange=()=>{
            if(!s.showControls.checked) setBranchMode(s,false);
            rebuild(s);
        };

        sectionTitle('枝条编辑');
        const scopeSel=rowEl('调整范围',select([['branch','仅所选枝条'],['tree','整个分枝树']]));
        scopeSel.value=s.scope;
        scopeSel.onchange=()=>{s.scope=scopeSel.value;rebuild(s);};
        s.strand=rowEl('编辑枝条',select([]));
        s.strand.onchange=()=>{s.selected=s.strand.value;rebuild(s);};
        const applyStrandMetric=(prop,val)=>{
            if(s.scope==='tree') {
                const fam=familyIds(s.model.paths,s.selected);
                const cur=s.selectedPath[prop]??1;
                if(prop==='tipRatio') {
                    for(const id of fam) {
                        const edit=s.edits[id]||={};
                        edit.tipRatio=val;
                    }
                } else {
                    const ratio=val/(cur||1);
                    const lo=prop==='width'?.2:.12, hi=prop==='width'?3.5:.9;
                    for(const fpath of s.model.paths) {
                        if(!fam.has(fpath.id)) continue;
                        const edit=s.edits[fpath.id]||={};
                        const next=Math.max(lo,Math.min(hi,+((edit[prop]??fpath[prop])*ratio).toFixed(3)));
                        edit[prop]=next;
                    }
                }
            } else {
                const edit=s.edits[s.selected]||={};
                edit[prop]=val;
            }
            rebuild(s);
        };
        s.strandSliders={
            width:makeSlider(body,'枝条宽度',.25,3.20,.02,1.10,v=>applyStrandMetric('width',v)),
            thick:makeSlider(body,'枝条厚度',.14,.80,.02,.34,v=>applyStrandMetric('thick',v)),
            tipRatio:makeSlider(body,'末梢收细',.35,1.60,.05,1.00,v=>applyStrandMetric('tipRatio',v)),
        };
        const branchButtons=document.createElement('div');
        Object.assign(branchButtons.style,{display:'flex',gap:'4px',margin:'8px 0'});
        body.append(branchButtons);
        s.addBranch=button('选点加分支',()=>{
            const active=!s.branchMode;
            if(active) s.showControls.checked=true;
            setBranchMode(s,active);
            rebuild(s);
        },branchButtons);
        s.removeBranch=button('删除所选分叉',()=>{
            const removed=new Set([s.selected]);
            s.branches=s.branches.filter(branch=>{
                if(!removed.has(branch.id) && !removed.has(branch.parentId)) return true;
                removed.add(branch.id);
                delete s.edits[branch.id];
                return false;
            });
            s.selected=s.selectedPath.parentId;
            setBranchMode(s,false);
            rebuild(s);
        },branchButtons);
        s.removeBranch.title='删除通过“选点加分支”创建的分叉及其子分叉；初始分叉请用上方滑块调整';
        s.hint=document.createElement('div');
        Object.assign(s.hint.style,{opacity:'.82',fontSize:'12px',marginTop:'4px'});
        body.append(s.hint);

        s.status=document.createElement('div');
        Object.assign(s.status.style,{margin:'0 0 8px',fontSize:'12px',opacity:'.9'});
        footer.append(s.status);
        const buttons=document.createElement('div'); Object.assign(buttons.style,{display:'flex',justifyContent:'space-between',gap:'6px'}); footer.append(buttons);
        button('重置曲线',()=>{
            if(s.scope==='tree') {
                for(const id of familyIds(s.model.paths,s.selected)) delete s.edits[id];
            } else {
                delete s.edits[s.selected];
            }
            rebuild(s);
        },buttons);
        const genBtn=button('生成方块',()=>insert(s),buttons);
        Object.assign(genBtn.style,{flex:'1 1 auto',fontWeight:'600'});
        button('关闭',close,buttons);
        const ray=new THREE.Raycaster();
        const point=(event,view)=>{
            const r=view.canvas.getBoundingClientRect();
            view.camera.updateMatrixWorld();
            ray.setFromCamera(new THREE.Vector2((event.clientX-r.left)/r.width*2-1,1-(event.clientY-r.top)/r.height*2),view.camera);
        };
        const pickBranchPoint=(event,view)=>{
            const rect=view.canvas.getBoundingClientRect();
            const camera=view.camera;
            camera.updateMatrixWorld();
            const cursor=new THREE.Vector2(event.clientX-rect.left,event.clientY-rect.top);
            const points=s.selectedPath.points.map(point=>vector(add(point,s.offset)));
            const screen=points.map(point=>{
                const cameraPoint=point.clone().applyMatrix4(camera.matrixWorldInverse);
                if(-cameraPoint.z<camera.near) return null;
                const depth=camera.isPerspectiveCamera ? -cameraPoint.z : 1;
                cameraPoint.applyMatrix4(camera.projectionMatrix);
                return { xy:new THREE.Vector2((cameraPoint.x+1)*rect.width/2,(1-cameraPoint.y)*rect.height/2), depth };
            });
            let nearest, limit=10*10;
            for(let i=0;i<screen.length-1;i++) {
                const a=screen[i], b=screen[i+1];
                if(!a || !b) continue;
                const segment=b.xy.clone().sub(a.xy);
                const length=segment.lengthSq();
                if(length<1e-4) continue;
                const fraction=THREE.MathUtils.clamp(cursor.clone().sub(a.xy).dot(segment)/length,0,1);
                const distance=cursor.distanceToSquared(segment.multiplyScalar(fraction).add(a.xy));
                if(distance>limit) continue;
                // Screen interpolation is linear only for orthographic cameras.
                const local=fraction*a.depth/mix(b.depth,a.depth,fraction);
                nearest={index:i,t:(i+local)/(points.length-1),point:points[i].clone().lerp(points[i+1],local)};
                limit=distance;
            }
            return nearest;
        };
        s.hidePick=()=>{if(s.pickMarker) s.pickMarker.visible=false;};
        s.start=event=>{
            if(event.button!==0||s.drag) return;
            const view=Preview.all.find(preview=>preview.canvas===event.currentTarget);
            if(!view) return;
            if(s.branchMode) {
                const hit=pickBranchPoint(event,view);
                if(!hit) return;
                event.preventDefault(); event.stopImmediatePropagation();
                const path=s.selectedPath;
                const side=(hit.point.x<s.offset[0]?-1:1)*(path.pieces[hit.index].axes[0][0]<0?-1:1);
                const id=`Branch_${s.nextBranch++}`;
                s.branches.push({id,parentId:path.id,t:hit.t,side});
                s.selected=id;
                setBranchMode(s,false);
                rebuild(s);
                return;
            }
            point(event,view); s.overlay.updateMatrixWorld(true);
            const handle=ray.intersectObjects(s.handles)[0]?.object;
            if(handle) {
                event.preventDefault(); event.stopImmediatePropagation();
                const kind=handle.userData.kind;
                const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(view.camera.getWorldDirection(new THREE.Vector3()),handle.position);
                const start=ray.ray.intersectPlane(plane,new THREE.Vector3());
                if(!start) return;
                const pathId=s.scope==='tree' ? familyRoot(s.model.paths,s.selected) : s.selected;
                s.drag={view,plane,start,kind,pathId,pointerId:event.pointerId,controlsEnabled:view.controls.enabled,base:s.edits[pathId]?.[kind]||[0,0,0]};
                view.controls.enabled=false;
                return;
            }
            s.pendingPick={x:event.clientX,y:event.clientY,view,pointerId:event.pointerId};
        };
        s.pointer=event=>{
            const drag=s.drag;
            if(!drag) {
                if(s.pendingPick && event.type==='pointerup' && event.pointerId===s.pendingPick.pointerId) {
                    const p=s.pendingPick;
                    s.pendingPick=null;
                    if(Math.hypot(event.clientX-p.x,event.clientY-p.y)<5 && s.previewMesh) {
                        point(event,p.view);
                        s.overlay.updateMatrixWorld(true);
                        const hit=ray.intersectObject(s.previewMesh)[0];
                        if(hit && hit.faceIndex!=null) {
                            const hitPath=s.model.boxes[Math.floor(hit.faceIndex/12)]?.path;
                            if(hitPath) {
                                s.selected=hitPath;
                                rebuild(s);
                            }
                        }
                    }
                    return;
                }
                if(event.type==='pointercancel'||event.type==='blur') s.pendingPick=null;
                if(!s.pickMarker) return;
                const view=event.type==='pointermove' && Preview.all.find(preview=>preview.canvas===event.target);
                const hit=view && !event.buttons && pickBranchPoint(event,view);
                s.pickMarker.visible=Boolean(hit);
                if(hit) s.pickMarker.position.copy(hit.point);
                return;
            }
            if(event.type!=='blur'&&event.pointerId!==drag.pointerId) return;
            if(event.type!=='pointermove') {endDrag(s);return;}
            point(event,drag.view);
            const hit=ray.ray.intersectPlane(drag.plane,new THREE.Vector3());
            if(!hit) return;
            event.preventDefault(); event.stopImmediatePropagation();
            const delta=hit.sub(drag.start).toArray();
            const edit=s.edits[drag.pathId]||={};
            edit[drag.kind]=add(drag.base,delta).map(v=>Math.max(-8,Math.min(8,v)));
            rebuild(s);
        };
        s.canvases=Preview.all.map(view=>view.canvas);
        for(const canvas of s.canvases) {
            canvas.addEventListener('pointerdown',s.start,true);
            canvas.addEventListener('pointerleave',s.hidePick);
        }
        for(const event of ['pointermove','pointerup','pointercancel','blur']) window.addEventListener(event,s.pointer,true);
        s.projectChanged=()=>{if(Project!==s.project) close();};
        Blockbench.on('select_project',s.projectChanged);
        Blockbench.on('close_project',close);
        setBranchMode(s,false);
        const view=Preview.selected||Preview.all.find(candidate=>candidate.canvas.isConnected);
        if(view) view.loadAnglePreset({projection:'perspective',position:[-16,24,-40],target:[0,19,1],fov:49});
        rebuild(s);
    }
    function installMcpBridge() {
        if(typeof globalThis==='undefined') return;
        if(globalThis.MCP_QUEUE==null) globalThis.MCP_QUEUE=[];
        if(!Array.isArray(globalThis.MCP_QUEUE)) return;
        const entry={
            plugin:'branch_root_bend_modeler',
            setup(mcp) {
                if(!mcp?.z?.object || typeof mcp.registerTool!=='function') return;
                const json=data=>typeof mcp.createJsonResult==='function'
                    ? mcp.createJsonResult(data)
                    : {content:[{type:'text',text:JSON.stringify(data,null,2)}]};
                const register=options=>{
                    try {
                        const dispose=mcp.registerTool(options);
                        if(typeof dispose==='function') mcpDisposers.push(dispose);
                    } catch(error) {
                        console.warn('[branch_root_bend_modeler] MCP 工具注册失败',error);
                    }
                };
                register({
                    name:'branch_root_bend_modeler_generate',
                    description:'生成一根带分支根、可弯曲的枝干造型（犄角、尾巴、藤蔓、管线、触手等）。优先传 source（现有方块名称或 UUID）以继承起点、朝向、宽厚与贴图；也可直接给世界坐标 anchor/direction。返回方块数、枝条路径、图集与 UV 审计。',
                    parameters:mcp.z.object({
                        source:mcp.z.string().optional().describe('起笔方块的名称或 UUID；推荐使用，可继承朝向、宽厚与面 UV'),
                        anchor:mcp.z.array(mcp.z.number()).min(3).max(3).optional().describe('世界坐标起点，仅在未提供 source 时使用'),
                        direction:mcp.z.array(mcp.z.number()).min(3).max(3).optional().describe('世界坐标生长方向，默认 [0,-1,0.2]'),
                        length:mcp.z.number().min(2).max(20).optional().describe('主枝长度'),
                        width:mcp.z.number().min(.25).max(3.2).optional().describe('枝干宽度'),
                        thick:mcp.z.number().min(.14).max(.8).optional().describe('枝干厚度'),
                        tipRatio:mcp.z.number().min(.35).max(1.6).optional().describe('末端相对宽度，<1 为收细'),
                        steps:mcp.z.number().int().min(2).max(10).optional().describe('主枝分段数'),
                        branches:mcp.z.number().int().min(0).max(2).optional().describe('初始子枝数量'),
                        bend:mcp.z.number().min(-3).max(3).optional().describe('侧弯幅度，负值反向'),
                        sweep:mcp.z.number().min(-2).max(3).optional().describe('沿背面方向的后掠幅度'),
                        levels:mcp.z.number().int().min(1).max(3).optional().describe('贴图质感档位'),
                        color:mcp.z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('无原贴图时使用的基础色'),
                        forks:mcp.z.array(mcp.z.object({
                            parent:mcp.z.string().default('MainBranch').describe('父枝条：MainBranch / SubBranch_1 / SubBranch_2 / 之前的 Branch_n'),
                            t:mcp.z.number().min(0).max(1).default(.5).describe('在父枝条上的位置比例 0-1'),
                            side:mcp.z.number().int().min(-1).max(1).default(1).describe('分叉方向：1 右侧 / -1 左侧')
                        })).max(12).optional().describe('额外分叉列表，按顺序生成 Branch_1…Branch_n')
                    }),
                    annotations:{title:'生成枝根弯曲枝干'},
                    execute(args) {
                        return json(generateBranch(args||{}));
                    }
                });
                register({
                    name:'branch_root_bend_modeler_list_defaults',
                    description:'列出枝根弯曲建模器的默认参数、取值范围与推荐调用流程，不修改工程。',
                    parameters:mcp.z.object({}),
                    annotations:{title:'列出枝根弯曲建模器参数',readOnlyHint:true},
                    execute() {
                        return json({
                            defaults:{...defaults},
                            ranges:{length:[2,20],width:[.25,3.2],thick:[.14,.8],tipRatio:[.35,1.6],steps:[2,10],branches:[0,2],bend:[-3,3],sweep:[-2,3],levels:[1,3],forks:[0,12]},
                            pathNames:['MainBranch','SubBranch_1','SubBranch_2','Branch_1','Branch_2'],
                            workflow:['先用模型查看工具找到目标方块名称','调用 generate 时传 source=方块名，可自动继承朝向与贴图','需要更多分叉时用 forks 指定 parent/t/side，或生成后在面板中继续加点'],
                            notes:['anchor 是世界坐标，内部按基准偏移 [0,16,0] 转换','需要 Bedrock 实体格式并处于编辑模式']
                        });
                    }
                });
                try {
                    const dispose=mcp.exposeAction('branch_root_bend_modeler_open',{
                        name:'branch_root_bend_modeler_open_panel',
                        description:'打开交互式枝根弯曲建模器面板，供用户手动调参、加分支和拖控制点。',
                        annotations:{title:'打开枝根弯曲建模器'}
                    });
                    if(typeof dispose==='function') mcpDisposers.push(dispose);
                } catch(error) {
                    console.warn('[branch_root_bend_modeler] MCP 动作暴露失败',error);
                }
            }
        };
        globalThis.MCP_QUEUE.push(entry);
        mcpQueueEntry=entry;
    }
    function removeMcpBridge() {
        if(mcpQueueEntry && Array.isArray(globalThis.MCP_QUEUE)) {
            const index=globalThis.MCP_QUEUE.indexOf(mcpQueueEntry);
            if(index>=0) globalThis.MCP_QUEUE.splice(index,1);
        }
        mcpQueueEntry=null;
        for(const dispose of mcpDisposers.splice(0)) {
            try { dispose(); } catch(error) { console.warn('[branch_root_bend_modeler] MCP 工具注销失败',error); }
        }
    }
    host.register('branch_root_bend_modeler',{
        title:'枝根弯曲建模器',
        author:'Codex',
        description:'通用分叉枝干建模工具：可从任意方块起笔，支持分支根、弯曲/后掠延展、树级微调与独立 UV 排包，适合犄角、尾巴、藤蔓、管线等造型；已接入 MCP 工具注册。',
        version:'1.0.0', min_version:'5.2.0', variant:'both', icon:'call_split',
        onload(){
            const baseCondition=()=>Project&&Modes.edit&&Format.bone_rig&&Format.optional_box_uv&&Format.rotate_cubes;
            const reg=(id,name,click,extraCondition)=>{
                const a=new Action(id,{name,icon:'call_split',condition:()=>baseCondition()&&(!extraCondition||extraCondition()),click});
                actions.push(a);
                MenuBar.addAction(a,'tools');
            };
            reg('branch_root_bend_modeler_open','枝根弯曲建模器',open);
            reg('branch_root_bend_modeler_quick','从选中方块延展枝干',()=>quickFromSelection(),()=>Cube.selected.length===1);
            installMcpBridge();
            if(typeof window!=='undefined') window.BranchRootBendModeler={open,quickFromSelection,generateBranch,defaults,build,packUV,audit,paintAtlasRGBA,toBedrockGeometry};
        },
        onunload(){
            removeMcpBridge();
            close();
            while(actions.length) actions.pop().delete();
            if(typeof window!=='undefined' && window.BranchRootBendModeler) delete window.BranchRootBendModeler;
        }
    });
})();
