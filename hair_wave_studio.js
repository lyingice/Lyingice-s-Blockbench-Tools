(() => {
    'use strict';
    const presets = {
        veil: {name: '披肩大波浪', spread: 1.24, length: 17.5, wave: 1.15, layers: 2, depth: 4.5, color: '#5368a9'},
        cascade: {name: '窄幅层瀑', spread: .82, length: 23, wave: .65, layers: 3, depth: 5.4, color: '#55467b'},
        curl: {name: '外翻卷尾', spread: 1.44, length: 13.5, wave: 1.55, layers: 2, depth: 3.4, color: '#277b77'}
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
    const domeSurface = (x, y, pad = 0) => {
        const ny = Math.max(-0.9, Math.min(0.95, (y - 10.35) / 3.96));
        const nx = Math.max(-0.96, Math.min(0.96, x / 3.92));
        return Math.sqrt(Math.max(0.02, 1 - nx * nx - ny * ny)) * (3.72 + pad);
    };
    const napeZ = (x, pad = 0) => {
        const nx = Math.max(-0.92, Math.min(0.92, x / 3.92));
        return 0.15 + Math.sqrt(Math.max(0.08, 1 - nx * nx)) * (3.10 + pad);
    };
    const curves = p => {
        const list=[];
        const hangBase=Math.max(3.8,p.length-5.0);
        for(let layer=0;layer<p.layers;layer++) {
            const count=layer===0?5:layer===1?6:5;
            const width=layer===0?2.15:layer===1?1.38:1.12;
            const thick=layer===0?.42:layer===1?.36:.34;
            const tone=layer===0?0:layer===1?2:1;
            for(let i=0;i<count;i++) {
                const u=2*i/(count-1)-1;
                const sign=u<0?-1:1;
                const uShift=layer===2?u*.84:u;
                const stagger=layer===0?(i%2===0?.02:-.03):Math.sin(i*2.3+layer)*.36;
                const length=Math.max(3.4,hangBase*(layer===2?.68:layer===1?.92:1.0)*(1-u*u*(layer===0?.12:.15))+stagger);
                const xStart=uShift*(layer===0?2.55:layer===1?2.85:2.45);
                const yStart=8.20-Math.abs(uShift)*.36-layer*.16;
                const zBase=napeZ(xStart,layer*.30);
                list.push({
                    id:`后发 ${layer+1}.${i+1}`, group:`Back_${layer+1}`, width, thick, tone,
                    minSteps:layer===0?4:layer===1?5:4, maxSteps:layer===0?7:layer===1?8:6,
                    guide:t=>[uShift*(.28+.18*ease(t)), mix(.02,.12,ease(Math.min(1,t/.35))), 1],
                    at:t=>{
                        const flow=ease(t);
                        const flare=flow*uShift*((layer===0?2.55:layer===1?3.15:2.65)*p.spread-(layer===0?.95:1.10));
                        const phase=t*4.4+Math.abs(uShift)*.55+layer*.45;
                        const waveAmp=layer===0?.09:.17;
                        const widthWave=Math.sin(phase)*Math.sin(t*Math.PI)*p.wave*(waveAmp+Math.abs(uShift)*(layer===0?.16:.30));
                        const sweep=p.depth*(.42*t+.58*flow)+layer*.26*flow+p.wave*(layer===0?.20:.38)*Math.sin(phase-.55)*Math.sin(t*Math.PI);
                        return [
                            xStart+flare+sign*widthWave,
                            yStart-length*t,
                            zBase+sweep
                        ];
                    }
                });
            }
        }
        for(let i=0;i<5;i++) {
            const u=(i-2)/2;
            const xStart=u*2.15;
            const yStart=13.78-u*u*.60;
            const zStart=.15-domeSurface(xStart,yStart,-.08);
            const drop=[5.55,4.75,4.10,4.65,5.60][i];
            list.push({
                id:`刘海 ${i+1}`, group:'Fringe', width:1.15, thick:.30, tone:1,
                minSteps:3, maxSteps:5,
                guide:()=>[-u*.42,-.12,1],
                at:t=>[
                    mix(xStart,u*2.82+Math.sin(i*1.9)*.08,ease(t)),
                    yStart-drop*t,
                    zStart-Math.max(0,1.42-Math.abs(u)*.36)*Math.sin(Math.min(1,t*.92)*Math.PI*.60)+ease(t)*.26+.20*Math.max(0,(t-.72)/.28)
                ]
            });
        }
        for(let i=0;i<2;i++) {
            const sign=i===0?-1:1;
            const x1=sign*3.05, y1=12.65, z1=.15-domeSurface(x1,y1,.02);
            list.push({
                id:`鬓发 ${sign<0?'左':'右'}1`, group:'Side_Locks', width:.98, thick:.34, tone:1,
                minSteps:4, maxSteps:6,
                guide:()=>[-sign*.74,-.08,.68],
                at:t=>[
                    sign*(3.05+.95*Math.sin(Math.min(1,t*1.12)*Math.PI*.65)-.78*ease(Math.max(0,(t-.46)/.54))),
                    y1-8.05*t,
                    z1-1.28*ease(t)+.20*Math.sin(t*4.4)
                ]
            });
            const sideLen=9.0+(p.wave>1.35?.95:0);
            const x2=sign*3.38, y2=12.25, z2=.15-domeSurface(x2,y2,.08)+.65;
            list.push({
                id:`鬓发 ${sign<0?'左':'右'}2`, group:'Side_Locks', width:.86, thick:.30, tone:2,
                minSteps:4, maxSteps:6,
                guide:()=>[-sign*.78,-.06,.62],
                at:t=>[
                    sign*(3.38+.85*Math.sin(Math.min(1,t*1.05)*Math.PI*.72)+.24*Math.sin(t*4.8)+ease(Math.max(0,(t-.65)/.35))*(p.spread-1)*.70),
                    y2-sideLen*t,
                    z2-1.10*ease(t)+p.depth*.14*ease(t)+.30*Math.sin(t*4.6)
                ]
            });
        }
        return list;
    };
    const subBranches = p => {
        const specs=[];
        const attach=(id,attachTo,opts)=>specs.push({id,attachTo,...opts});
        const hangBase=Math.max(3.8,p.length-5.0);
        for(let i=0;i<6;i++) {
            const u=2*i/5-1;
            const sign=u<0?-1:1;
            const pid=`后发 2.${i+1}`;
            const curl=Math.max(0,p.wave-.35);
            const hookSide=Math.abs(u)<.25?(i%2===0?1:-1):sign;
            attach(`分束 ${pid}a`,pid,{
                t:.50-Math.abs(u)*.05,
                side:hookSide,
                lateralFrac:.18,
                backShift:.06,
                width:.68, thick:.28,
                tone:i%2===0?1:0,
                length:Math.max(2.6,hangBase*(.42-Math.abs(u)*.04)),
                swing:hookSide*(.68+curl*.72),
                lift:.42+curl*.32,
                tipHook:hookSide*curl*.45,
                minSteps:3, maxSteps:5,
            });
            if(i===0||i===1||i===4||i===5) {
                attach(`分束 ${pid}b`,pid,{
                    t:.36,
                    side:sign,
                    lateralFrac:.24,
                    backShift:.05,
                    width:.78, thick:.29,
                    tone:1,
                    length:Math.max(3.0,hangBase*.46),
                    swing:sign*(.92*p.spread+.35+curl*.45),
                    lift:.46+p.wave*.22,
                    tipHook:-sign*curl*.38,
                    minSteps:3, maxSteps:5,
                });
            }
        }
        for(let i=0;i<5;i++) {
            const u=2*i/4-1;
            const sign=u<0?-1:1;
            const pid=`后发 1.${i+1}`;
            if(i===0||i===4) {
                attach(`分束 ${pid}w`,pid,{
                    t:.38,
                    side:sign,
                    lateralFrac:.24,
                    backShift:-.06,
                    width:.88, thick:.30,
                    tone:2,
                    length:Math.max(3.2,hangBase*.44),
                    swing:sign*(1.05*p.spread+.32),
                    lift:-.45,
                    tipHook:sign*Math.max(0,p.wave-.5)*.38,
                    minSteps:3, maxSteps:5,
                });
            } else {
                const sgn=i===2?1:-sign;
                attach(`分束 ${pid}t`,pid,{
                    t:.60,
                    side:sgn,
                    lateralFrac:.16,
                    backShift:-.05,
                    width:.74, thick:.27,
                    tone:1,
                    length:Math.max(2.4,hangBase*.32),
                    swing:sgn*(.55+p.wave*.24),
                    lift:-.38,
                    tipHook:0,
                    minSteps:3, maxSteps:4,
                });
            }
        }
        for(let i=0;i<4;i++) {
            const pid=`刘海 ${i+1}`;
            const sgn=i%2===0?1:-1;
            attach(`分束 ${pid}`,pid,{
                t:.40+(i%2)*.06,
                side:sgn,
                lateralFrac:.22,
                backShift:-.06,
                width:.42, thick:.21,
                tone:2,
                length:2.75+(i===0||i===3?.55:0),
                swing:sgn*.52,
                lift:-.36,
                tipHook:0,
                minSteps:3, maxSteps:4,
            });
        }
        for(const sideName of ['左','右']) {
            const sign=sideName==='左'?-1:1;
            const pid=`鬓发 ${sideName}1`;
            attach(`分束 ${pid}`,pid,{
                t:.48,
                side:-sign,
                lateralFrac:.20,
                backShift:-.05,
                width:.52, thick:.23,
                tone:2,
                length:4.1,
                swing:-sign*.78,
                lift:-.45,
                tipHook:-sign*.22,
                minSteps:3, maxSteps:4,
            });
        }
        return specs;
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
    function build(p, edits={}, branches=[]) {
        const boxes=[], paths=[];
        const byId=new Map();
        const box=(center,size,axes,tone,group,path='',uvGroup='',t0=0,t1=1)=>({center,size,axes,tone,group,path,uvGroup:uvGroup||path,t0,t1});
        const identity=[[1,0,0],[0,1,0],[0,0,1]];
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
        if (p.crown !== false) {
            let slabId=0, merId=0;
            const addCrownSlab=(center,size,tone)=>{boxes.push(box(center,size,identity,tone,'Crown','',`__crown_s_${slabId++}`,0,1));};
            // Inner skull shadow seal + PartKit-style 3-tier stepped dome cap (smoothly seated into back/side shell)
            addCrownSlab([0,10.65,.78],[5.80,5.30,4.50],0);
            addCrownSlab([0,13.28,.45],[5.50,.80,4.25],1);
            addCrownSlab([0,13.90,.32],[4.20,.52,3.75],1);
            addCrownSlab([0,14.32,.25],[2.90,.40,2.95],1);
            for(const sign of [-1,1]) {
                addCrownSlab([sign*3.12,13.22,.42],[.76,.70,3.25],1);
                addCrownSlab([sign*2.44,13.85,.32],[.70,.46,2.75],1);
                addCrownSlab([sign*1.78,14.27,.26],[.66,.34,2.05],1);
            }
            const addMeridian=(az,startPhi,endPhi,width,thick,ts)=>{
                const ca=Math.cos(az), sa=Math.sin(az);
                const backFade=Math.max(0,ca);
                const posAt=t=>{
                    const phi=mix(startPhi,endPhi,t);
                    const sRaw=Math.sin(phi);
                    const sp=phi>1.38?mix(sRaw,Math.max(sRaw,.86),.62*backFade):sRaw;
                    return [sa*sp*3.74,10.35+Math.cos(phi)*3.90,.15+ca*sp*3.76];
                };
                const curve={
                    id:'', uvGroup:`__crown_m_${merId++}`, group:'Crown', width, thick, tone:1,
                    guide:t=>{
                        const phi=mix(startPhi,endPhi,t);
                        const sp=Math.max(.18,Math.sin(phi));
                        return [sa*sp,Math.cos(phi),ca*sp];
                    }
                };
                buildPieces(curve,ts,posAt);
            };
            for(let i=0;i<5;i++) {
                const az=(i-2)*.42;
                addMeridian(az,.54,2.24,i===2?2.10:1.86,.42,[0,.24,.48,.74,1]);
            }
            for(const sign of [-1,1]) {
                addMeridian(sign*1.20,.58,2.14,1.68,.38,[0,.28,.56,.82,1]);
                addMeridian(sign*1.56,.66,2.00,1.56,.36,[0,.33,.67,1]);
            }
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
        for(const curve of curves(p)) addPath(curve);
        for(const spec of subBranches(p)) {
            const parent=byId.get(spec.attachTo);
            if(parent) addPath(attachedCurve(parent,spec));
        }
        for(const branch of branches) {
            const parent=byId.get(branch.parentId);
            if(parent) addPath(branchCurve(parent,branch));
        }
        const packed=packUV(boxes);
        return {boxes,paths,levels:p.levels??2,atlasSize:packed.atlasSize,uvSig:packed.uvSig};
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
        const outer=model.paths.filter(path=>path.group.startsWith('Back'));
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
            const isCrown=item.group==='Crown';
            const isSeal=item.uvGroup==='__crown_s_0';
            const isFringe=item.group==='Fringe'||item.group==='Side_Locks';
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
                        if(isSeal) {
                            l-=.14; s=clamp(s*.88,0,1); h+=.02;
                        } else if(levels>=2) {
                            // Cool shadow shift at hair roots / underlayers
                            const rootDark=vFrac<.24?(1-vFrac/.24)*(levels===2?.10:.14):0;
                            l-=rootDark;
                            if(item.tone===0 || face==='north') {l-=.02; h+=.022;}
                            // Luminous tip lift on front bangs, side locks, and outer back layers
                            if((isFringe||item.tone>=1)&&vFrac>.62) {
                                const tip=(vFrac-.62)/.38;
                                l+=tip*(levels>=3?(isFringe?.14:.11):.09);
                                h-=.015*tip;
                            }
                            if(levels>=3) {
                                // Anime angel-ring specular highlight band on upper/outer surfaces
                                const ringCenter=isCrown?.40:(isFringe?.30:.26);
                                const ringDist=Math.abs(vFrac-ringCenter);
                                if((!isCrown&&ringDist<.13)||(isCrown&&face!=='down'&&ringDist<.20)) {
                                    const spec=Math.pow(1-ringDist/(isCrown?.20:.13),1.7);
                                    const mult=(face==='south'||face==='up')?1:(face==='north'?.25:.55);
                                    l+=spec*.16*mult;
                                    s=clamp(s-.08*spec*mult,0,1);
                                }
                                // Crisp outer edge groove on wide >=3px faces for strand separation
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
        const id=`geometry.hair_wave_${params.key||'custom'}`;
        const rootName=`Hair_${params.key||'custom'}`;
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
        const branchPaths=new Map(model.paths.filter(path=>path.parentId).map(path=>[path.id,path]));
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
            const branch=branchPaths.get(item.path);
            const bName=branch?.id??item.group;
            if(!byGroup.has(bName)) {
                const parent=branch?(branchPaths.has(branch.parentId)?branch.parentId:branch.group):rootName;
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
        if(typeof module!=='undefined') module.exports={presets,build,packUV,audit,palette,strandUV,faceUV,uvOverlapCount,paintAtlasRGBA,toBedrockGeometry,atlasSize:defaultAtlasSize,texelDensity,familyRoot,familyIds};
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
    function syncStrands(s) {
        const paths=s.model.paths;
        s.selectedPath=paths.find(path=>path.id===s.selected) ?? paths[0];
        s.selected=s.selectedPath.id;
        const fam=familyIds(paths,s.selected);
        const name=id=>id.startsWith('Branch_')?`分支 ${id.slice(7)}`:id;
        const label=path=>{
            const tag=fam.has(path.id)&&path.id!==s.selected?'★ ':'';
            if(path.parentId) return `${tag}  └ ${name(path.id)} · ${name(path.parentId)}`;
            if(path.attachTo) return `${tag}  ├ ${path.id}`;
            return `${tag}${path.id}`;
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
            ? '将鼠标移到青线上，出现粉点后单击确定分叉位置。'
            : '视口单击发束可高亮整条发系；拖青点调弯曲，拖橙点调发梢。';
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
            const path=s.scope==='family'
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
        s.status.textContent=`${s.model.paths.length} 束 · ${s.model.boxes.length} 块 | ${atlasW}×${atlasH} | 接缝 ${result.seams} · 重叠 ${result.uvOverlaps} · UV错 ${result.invalidUV}`;
        s.status.title='每个发束分段独立占岛，绝不重叠；可在绘图模式单独精修任意一束。';
    }
    function insert(s) {
        if(Project!==s.project || !Modes.edit || !Format.optional_box_uv || !Format.rotate_cubes || !Format.bone_rig) {
            Blockbench.showQuickMessage('请在原 Bedrock 项目的编辑模式中应用。',2200);
            return false;
        }
        if(Format.single_texture && Texture.all.length) {
            Blockbench.showQuickMessage('这个项目使用共用贴图，无法追加独立图谱。请用空白 Bedrock 项目生成整套发型。',3300);
            return false;
        }
        const [atlasW,atlasH]=s.model.atlasSize||defaultAtlasSize;
        const bitmap=paintAtlas(s.model,s.params.color,s.model.levels);
        const setProjSize=!Format.per_texture_uv_size && Texture.all.length===0;
        const nativeW=setProjSize ? atlasW : (Project.texture_width||16);
        const nativeH=setProjSize ? atlasH : (Project.texture_height||16);
        const texture=new Texture({name:`Hair_${s.key}.png`}).fromDataURL(bitmap.toDataURL());
        // Texture 构造函数不会采用 options.uv_width，需在加载前显式写入，避免 Blockbench 按项目默认 UV 尺寸解释。
        texture.uv_width=atlasW;
        texture.uv_height=atlasH;
        const elements=[],groups=[],textures=[];
        const aspects={elements,groups,textures,selection:true};
        if(setProjSize) aspects.uv_mode=true;
        Undo.initEdit(aspects);
        try {
            if(setProjSize) {
                Project.texture_width=atlasW;
                Project.texture_height=atlasH;
            }
            texture.add(false);
            texture.select();
            textures.push(texture);
            const usedNames=new Set(Group.all.map(group=>group.name));
            const uniqueName=name=>{
                let out=name, i=1;
                while(usedNames.has(out)) out=`${name}.${String(i++).padStart(3,'0')}`;
                usedNames.add(out);
                return out;
            };
            const root=new Group({name:uniqueName(`Hair_${s.key}`),origin:s.offset});
            root.init();
            groups.push(root);
            const branchPaths=new Map(s.model.paths.filter(path=>path.parentId).map(path=>[path.id,path]));
            const byGroup=new Map();
            const mapUV=rect=>Format.per_texture_uv_size ? rect : rect.map((n,i)=>n*(i%2?nativeH/atlasH:nativeW/atlasW));
            for(const item of s.model.boxes) {
                const branch=branchPaths.get(item.path);
                const key=branch?.id ?? item.group;
                if(!byGroup.has(key)) {
                    const parent=branch ? byGroup.get(branchPaths.has(branch.parentId)?branch.parentId:branch.group) : root;
                    const origin=branch ? add(branch.points[0],s.offset) : s.offset;
                    const group=new Group({name:uniqueName(key),origin}).addTo(parent).init();
                    byGroup.set(key,group);
                    groups.push(group);
                }
                const center=add(item.center,s.offset), half=mul(item.size,.5);
                const euler=new THREE.Euler().setFromRotationMatrix(rotation(item),Format.euler_order||'XYZ');
                const data=Object.fromEntries(faces.map(face=>[face,{
                    uv:mapUV(faceUV(item,face,s.model.levels)),
                    texture:texture.uuid
                }]));
                const cube=new Cube({name:item.path||'Cap',box_uv:false,autouv:0,origin:center,from:sub(center,half),to:add(center,half),rotation:[euler.x,euler.y,euler.z].map(v=>THREE.MathUtils.radToDeg(v)),faces:data}).addTo(byGroup.get(key)).init();
                elements.push(cube);
            }
            Undo.finishEdit('生成波浪长发',aspects);
            Canvas.updateAllUVs?.();
            Canvas.updatePixelGrid?.();
        } catch(error) {
            Undo.cancelEdit(true);
            throw error;
        }
        close();
        Canvas.updateAll();
        Blockbench.showQuickMessage(`已生成 ${elements.length} 个方块（${atlasW}×${atlasH} 独立 UV），可一次撤销。`,2400);
        return true;
    }
    function generateHair(presetKey='veil',overrides={},offset=[0,16,0]) {
        if(!Project || !Modes.edit || !Format.optional_box_uv || !Format.rotate_cubes || !Format.bone_rig) {
            return {ok:false,error:'当前不是可写的 Bedrock 实体工程编辑模式。'};
        }
        const key=presets[presetKey]?presetKey:'veil';
        const params={...presets[key],crown:true,levels:3,...overrides};
        const model=build(params,{},[]);
        const auditResult=audit(model);
        const result={ok:false,key,preset:presets[key].name,color:params.color,crown:params.crown!==false,levels:params.levels,boxes:model.boxes.length,paths:model.paths.length,atlas:model.atlasSize,audit:auditResult,offset};
        result.ok=insert({project:Project,key,params,model,offset});
        if(!result.ok) result.error='插入被取消，请检查工程格式（需要 Bedrock 实体编辑模式）。';
        return result;
    }
    function quickGenerate(presetKey='veil',overrides={}) {
        return generateHair(presetKey,overrides,overrides.offset||[0,16,0]).ok;
    }
    function open() {
        close();
        const s={
            project:Project, key:'veil',
            params:{...presets.veil,crown:true,levels:3},
            edits:{}, branches:[], nextBranch:1, selected:'后发 2.4', scope:'single',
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
        const heading=document.createElement('strong'); heading.textContent='波浪长发生成器';
        header.append(heading); panel.append(header);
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

        const fullBox=document.createElement('div'); body.append(fullBox);
        const variant=rowEl('造型预设',select(Object.entries(presets).map(([key,value])=>[key,value.name])),fullBox);
        const tint=document.createElement('input'); tint.type='color'; tint.value=s.params.color; rowEl('发色基调',tint);
        tint.oninput=()=>{s.params.color=tint.value;rebuild(s);};
        const levels=rowEl('贴图质感',select([['1','1 档极简'],['2','2 档赛璐璐'],['3','3 档渐变高光']]));
        levels.value=String(s.params.levels);
        levels.onchange=()=>{s.params.levels=Number(levels.value);rebuild(s);};

        const sliders={};
        for(const [key,label,min,max,step] of [['length','长度',9,25,.25],['spread','蓬松展开',.55,1.65,.01],['wave','波浪卷曲',.3,1.8,.01],['depth','后倾深度',2,7,.05],['layers','层次层数',2,3,1]]) {
            sliders[key]=makeSlider(body,label,min,max,step,s.params[key],v=>{s.params[key]=v;rebuild(s);});
        }
        const crown=document.createElement('input'); crown.type='checkbox'; crown.checked=s.params.crown;
        row('生成后脑发帽',crown,fullBox);
        crown.onchange=()=>{s.params.crown=crown.checked;rebuild(s);};

        const adv=document.createElement('details');
        Object.assign(adv.style,{marginTop:'8px',paddingTop:'6px',borderTop:'1px dashed var(--color-border)'});
        const sum=document.createElement('summary');
        sum.textContent='高级塑形（发束微调 / 加分支）';
        Object.assign(sum.style,{cursor:'pointer',fontWeight:'600',marginBottom:'6px',userSelect:'none'});
        adv.append(sum);
        body.append(adv);

        const scopeSel=rowEl('调整范围',select([['single','个体单束'],['family','整条发系']]),adv);
        scopeSel.onchange=()=>{s.scope=scopeSel.value;rebuild(s);};
        s.strand=rowEl('编辑发束',select([]),adv);
        s.strand.onchange=()=>{s.selected=s.strand.value;rebuild(s);};

        const applyStrandMetric=(prop,val)=>{
            if(s.scope==='family') {
                const fam=familyIds(s.model.paths,s.selected);
                const cur=s.selectedPath[prop]??(prop==='tipRatio'?1:s.selectedPath[prop]);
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
            width:makeSlider(adv,'发束宽度',.25,3.20,.02,1.10,v=>applyStrandMetric('width',v)),
            thick:makeSlider(adv,'发束厚度',.14,.80,.02,.34,v=>applyStrandMetric('thick',v)),
            tipRatio:makeSlider(adv,'段宽渐变',.35,1.60,.05,1.00,v=>applyStrandMetric('tipRatio',v)),
        };

        s.highlightFamily=document.createElement('input'); s.highlightFamily.type='checkbox'; s.highlightFamily.checked=true;
        rowEl('高亮选中发系',s.highlightFamily,adv);
        s.highlightFamily.onchange=()=>rebuild(s);

        s.showControls=document.createElement('input'); s.showControls.type='checkbox'; s.showControls.checked=false;
        rowEl('显示发束控制点',s.showControls,adv);
        s.showControls.onchange=()=>{
            if(!s.showControls.checked) setBranchMode(s,false);
            rebuild(s);
        };
        adv.ontoggle=()=>{
            if(adv.open && !s.showControls.checked) {
                s.showControls.checked=true;
                rebuild(s);
            }
        };

        variant.onchange=()=>{
            s.key=variant.value;
            Object.assign(s.params,presets[s.key]);
            s.edits={};
            for(const [key,{input,output}] of Object.entries(sliders)) {
                input.value=String(s.params[key]);
                output.value=input.value;
            }
            tint.value=s.params.color;
            rebuild(s);
        };
        const anchor=document.createElement('input'); anchor.type='number'; anchor.value='16'; anchor.step='.25'; anchor.style.width='70px';
        rowEl('基准高度 Y',anchor,adv);
        anchor.onchange=()=>{if(anchor.value!==''&&Number.isFinite(Number(anchor.value))) {s.offset[1]=Number(anchor.value);rebuild(s);}};
        const branchButtons=document.createElement('div');
        Object.assign(branchButtons.style,{display:'flex',gap:'4px',margin:'8px 0'});
        adv.append(branchButtons);
        s.addBranch=button('选点加分支',()=>{
            const active=!s.branchMode;
            if(active) s.showControls.checked=true;
            setBranchMode(s,active);
            rebuild(s);
        },branchButtons);
        s.removeBranch=button('删除分支',()=>{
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
        s.removeBranch.title='删除所选分支及其子分支';
        s.hint=document.createElement('div');
        Object.assign(s.hint.style,{opacity:'.82',fontSize:'12px',marginTop:'4px'});
        adv.append(s.hint);

        s.status=document.createElement('div');
        Object.assign(s.status.style,{margin:'0 0 8px',fontSize:'12px',opacity:'.9'});
        footer.append(s.status);
        const buttons=document.createElement('div'); Object.assign(buttons.style,{display:'flex',justifyContent:'space-between',gap:'6px'}); footer.append(buttons);
        button('重置曲线',()=>{
            if(s.scope==='family') {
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
                const pathId=s.scope==='family' ? familyRoot(s.model.paths,s.selected) : s.selected;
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
            plugin:'hair_wave_studio',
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
                        console.warn('[hair_wave_studio] MCP 工具注册失败',error);
                    }
                };
                register({
                    name:'hair_wave_studio_generate',
                    description:'在当前 Bedrock 实体工程中生成一整套波浪长发（含发帽与分层发束，单次可撤销）。返回方块数、发束数、图集尺寸与 UV 审计结果。',
                    parameters:mcp.z.object({
                        preset:mcp.z.enum(['veil','cascade','curl']).default('veil').describe('造型预设：veil 披肩大波浪 / cascade 窄幅层瀑 / curl 外翻卷尾'),
                        color:mcp.z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().describe('发色十六进制，如 #5368a9'),
                        length:mcp.z.number().min(9).max(25).optional().describe('长发长度'),
                        spread:mcp.z.number().min(.55).max(1.65).optional().describe('横向蓬松展开'),
                        wave:mcp.z.number().min(.3).max(1.8).optional().describe('波浪卷曲强度'),
                        depth:mcp.z.number().min(2).max(7).optional().describe('向后倾斜深度'),
                        layers:mcp.z.number().int().min(2).max(3).optional().describe('后发层次数'),
                        levels:mcp.z.number().int().min(1).max(3).optional().describe('贴图质感档位'),
                        crown:mcp.z.boolean().optional().describe('是否生成后脑发帽'),
                        offset:mcp.z.array(mcp.z.number()).min(3).max(3).optional().describe('整体世界坐标偏移，默认 [0,16,0]')
                    }),
                    annotations:{title:'生成波浪长发'},
                    execute(args) {
                        const overrides={};
                        for(const key of ['length','spread','wave','depth','layers','levels','crown']) {
                            if(args[key]!==undefined) overrides[key]=args[key];
                        }
                        if(args.color) overrides.color=args.color;
                        const offset=Array.isArray(args.offset)&&args.offset.length===3 ? args.offset.map(Number) : [0,16,0];
                        return json(generateHair(args.preset??'veil',overrides,offset));
                    }
                });
                register({
                    name:'hair_wave_studio_list_presets',
                    description:'列出波浪长发生成器的内置预设与可调参数范围，不修改工程。',
                    parameters:mcp.z.object({}),
                    annotations:{title:'列出波浪长发预设',readOnlyHint:true},
                    execute() {
                        return json({
                            presets:Object.entries(presets).map(([id,p])=>({id,name:p.name,color:p.color,length:p.length,spread:p.spread,wave:p.wave,layers:p.layers,depth:p.depth})),
                            parameterRanges:{length:[9,25],spread:[.55,1.65],wave:[.3,1.8],depth:[2,7],layers:[2,3],levels:[1,3]},
                            notes:['offset 为世界坐标偏移，默认 [0,16,0]','需要 Bedrock 实体格式并处于编辑模式']
                        });
                    }
                });
                try {
                    const dispose=mcp.exposeAction('hair_wave_studio_open',{
                        name:'hair_wave_studio_open_panel',
                        description:'打开交互式波浪长发生成器面板，供用户手动调参。',
                        annotations:{title:'打开波浪长发生成器'}
                    });
                    if(typeof dispose==='function') mcpDisposers.push(dispose);
                } catch(error) {
                    console.warn('[hair_wave_studio] MCP 动作暴露失败',error);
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
            try { dispose(); } catch(error) { console.warn('[hair_wave_studio] MCP 工具注销失败',error); }
        }
    }
    host.register('hair_wave_studio',{
        title:'波浪长发生成器',author:'Codex',description:'程序化波浪长发与发帽生成器：三套预设、分层发束、独立不重叠渐变 UV 排包，支持一键生成与 MCP 快捷触发。',version:'2.1.0',min_version:'5.2.0',variant:'both',icon:'gesture',
        onload(){
            const reg=(id,name,click)=>{
                const a=new Action(id,{name,icon:'gesture',condition:()=>Project&&Modes.edit&&Format.bone_rig&&Format.optional_box_uv&&Format.rotate_cubes,click});
                actions.push(a);
                MenuBar.addAction(a,'tools');
            };
            reg('hair_wave_studio_open','波浪长发生成器',open);
            reg('hair_wave_studio_quick_veil','一键生成：披肩大波浪',()=>quickGenerate('veil'));
            reg('hair_wave_studio_quick_cascade','一键生成：窄幅层瀑',()=>quickGenerate('cascade'));
            reg('hair_wave_studio_quick_curl','一键生成：外翻卷尾',()=>quickGenerate('curl'));
            installMcpBridge();
            if(typeof window!=='undefined') window.HairWaveStudio={open,quickGenerate,generateHair,presets,build,packUV,audit,paintAtlasRGBA,toBedrockGeometry};
        },
        onunload(){
            removeMcpBridge();
            close();
            while(actions.length) actions.pop().delete();
            if(typeof window!=='undefined' && window.HairWaveStudio) delete window.HairWaveStudio;
        }
    });
})();
