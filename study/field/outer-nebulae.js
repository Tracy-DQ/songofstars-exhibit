"use strict";

function skyDustMotion(phase,offset) {
  const travel = Math.sin(phase);
  const bend = 1-Math.cos(phase);
  return {
    travel,bend,
    length:1+.17*(travel*Math.cos(offset+.8)+bend*Math.sin(offset+.8)),
    breadth:1+.29*(travel*Math.cos(offset)+bend*Math.sin(offset)),
    taper:.24*(travel*Math.cos(offset+.6)-bend*Math.sin(offset+.6)),
  };
}

function createOuterNebulae(worker = null) {
  const tau = 2*Math.PI;
  const palettes = {
    rose:[[124,44,87],[104,51,123],[93,46,99]],
    blue:[[44,72,137],[57,74,132],[80,59,127]],
    violet:[[89,54,130],[79,66,133],[102,52,119]],
  };
  const cellSize = 1.55;
  const tileSize = .24;
  const resolution = 112;
  const frameCount = 6;
  const frameSeconds = 6;
  const depths = [.88,.66,.42];
  const regions = new Map();
  const tiles = new Map();
  const waiting = new Map();
  let active;
  let revision = 0;
  let staticRevision = 0;

  function cache(key,tile) {
    tiles.set(key,tile);
    if (tiles.size>340) {
      const oldest = tiles.keys().next().value;
      tiles.get(oldest)?.close?.();
      tiles.delete(oldest);
    }
  }

  function sendNext() {
    if (!worker || active) return;
    const now = performance.now();
    let next;
    for (const [key,job] of waiting) {
      if (now-job.updated>850) waiting.delete(key);
      else if (!next || job.priority<next.priority || (job.priority===next.priority && job.updated>next.updated)) next=job;
    }
    if (!next) return;
    waiting.delete(next.key);
    active=next.key;
    worker.postMessage(next);
  }

  if (worker) {
    worker.onmessage = ({data:{key,tile}}) => {
      active=undefined;
      cache(key,tile);
      revision++;
      if (key.split("/")[2]==="0") staticRevision++;
      sendNext();
    };
    worker.onerror = () => {
      worker.terminate();
      worker=null;
      active=undefined;
      waiting.clear();
    };
  }
  const transparent = [0,0,0];

  function hash(x,y,salt) {
    let n = Math.imul(x ^ salt,1597334677) ^ Math.imul(y,3812015801);
    n = Math.imul(n ^ n >>> 16,0x7feb352d);
    n = Math.imul(n ^ n >>> 15,0x846ca68b);
    return ((n ^ n >>> 16) >>> 0) / 4294967296;
  }

  function smooth(from,to,value) {
    const t = Math.max(0,Math.min(1,(value-from)/(to-from)));
    return t*t*(3-2*t);
  }

  function noise(x,y,salt) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const u = smooth(0,1,x-ix), v = smooth(0,1,y-iy);
    const top = hash(ix,iy,salt)*(1-u)+hash(ix+1,iy,salt)*u;
    const bottom = hash(ix,iy+1,salt)*(1-u)+hash(ix+1,iy+1,salt)*u;
    return top*(1-v)+bottom*v;
  }

  function outside(x,y) {
    // Preserve the full authored dust texture and its original edge falloff.
    return Math.hypot(Math.max(-x,0,x-1),Math.max(-y,0,y-1));
  }

  function feature(x,y,length,width,angle,bend,color,strength,kind,phase,depth=.66) {
    return {
      x,y,length,width,bend,color,strength,kind,phase,depth,
      cos:Math.cos(angle),sin:Math.sin(angle),radius:2.65*length+4.15*width,
    };
  }

  function arrangement(x,y,size,angle,palette,style,strength,phase,detail,depth=.66) {
    const colors = palettes[palette];
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const part = (along,across,length,width,turn,bend,color,amount,kind) => feature(
      x+size*(along*cos-across*sin),y+size*(along*sin+across*cos),
      size*length,size*width,angle+turn,bend,colors[color],strength*amount,kind,phase+turn*4,depth);
    if (style==="knot") {
      const lobes = [
        part(-.16,.08,.56,.47,.54,.27,0,.68,"knot"),
        part(.23,-.21,.46,.39,-.61,-.45,0,.56,"knot"),
        part(.34,.27,.54,.34,.86,.54,1,.43,"knot"),
        part(-.56,-.11,.48,.28,-.43,-.35,2,.29,"veil"),
      ];
      if (detail>.49) lobes.push(part(.13,.56,.32,.21,.70,.53,1,.26,"knot"));
      return lobes;
    }
    if (style==="arc") {
      const shapes = [
        part(0,0,1.05,.17,0,1.28,0,.84,"arc"),
        part(-.48,.21,.53,.105,-.30,.64,0,.36,"ribbon"),
        part(.38,-.16,.65,.11,.08,1.18,1,.49,"arc"),
        part(.36,.09,.49,.024,.20,.63,2,.48,"ray"),
      ];
      if (detail>.49) shapes.push(part(-.66,-.24,.31,.065,-.20,.31,2,.33,"ribbon"));
      return shapes;
    }
    if (style==="ribbon") {
      const shapes = [
        part(0,0,1,.14,0,.63,0,.78,"ribbon"),
        part(.30,.07,.63,.084,-.10,.28,1,.43,"ribbon"),
        part(-.05,-.09,.98,.020,.10,.41,0,.79,"ray"),
      ];
      if (detail>.23) shapes.push(part(-.47,.24,.41,.067,-.31,-.34,2,.39,"ribbon"));
      if (detail>.71) shapes.push(part(.34,-.16,.64,.018,-.22,.19,1,.34,"ray"));
      return shapes;
    }
    return [
      part(0,0,1.14,.015,0,.22,0,.68,"ray"),
      part(.23,.12,.58,.103,-.20,.35,1,.28,"veil"),
    ];
  }

  const skyAspect = 1084/1450;
  const defaultViewWidth = .665;
  const tag = (category,shapes)=>shapes.map(shape=>({...shape,category}));

  function complexCloud({x,y,size,angle,phase,seed}) {
    let salt=seed;
    const next=()=>hash(seed,137,++salt);
    const rose=[151,53,102];
    const violet=[101,65,161];
    const blue=[48,91,177];
    const [main,middle,accent]=[
      [rose,violet,blue],[blue,violet,rose],[violet,blue,rose],[violet,rose,blue],
    ][Math.floor(next()*4)];
    const cos=Math.cos(angle),sin=Math.sin(angle);
    const back=next()<.55 ? .42 : .66;
    const front=next()<.72 ? .88 : .66;
    const part=(along,across,length,width,turn,bend,color,strength,kind,depth) => feature(
      x+size*(along*cos-across*sin),y+size*(along*sin+across*cos),
      size*length,size*width*(kind==="ray" ? 1 : 1.30),angle+turn,bend,color,strength*1.12,kind,phase+turn*5,depth);
    const family=next();
    let shapes;
    if (family<.43) {
      shapes=[
        part(-.23,-.16,.60,.48,-.45,.24,[accent,middle,main],.90,"knot",front),
        part(.26,.26,.54,.42,.49,-.40,[main,main,middle],.75,"knot",front),
        part(.08,-.32,.71,.29,-.23,-.18,[middle,accent,accent],.62,"veil",back),
      ];
    } else if (family<.75) {
      shapes=[
        part(-.12,.10,.95,.25,.16,1.22,[accent,middle,main],.96,"arc",front),
        part(.27,-.23,.57,.27,.68,.58,[main,main,middle],.65,"knot",front),
        part(-.40,-.21,.47,.14,-.38,.83,[accent,accent,middle],.54,"arc",back),
      ];
    } else {
      shapes=[
        part(-.35,.04,.69,.22,-.37,.64,[main,main,middle],.83,"ribbon",front),
        part(.28,.11,.73,.23,.42,-.57,[middle,accent,accent],.77,"ribbon",front),
        part(.02,-.20,.53,.27,.57,-.44,[main,middle,accent],.51,"veil",back),
      ];
    }
    const rayChance=next();
    const rayCount=rayChance<.48 ? 0 : rayChance<.88 ? 1 : 2;
    for (let i=0;i<rayCount;i++) {
      const along=(next()-.5)*.74;
      const across=(next()-.5)*.84;
      const length=.32+.44*next();
      const width=.016+.019*next();
      const turn=(next()-.5)*1.25;
      const bend=(next()-.5)*2.1;
      shapes.push(part(along,across,length,width,turn,bend,[main,middle,accent],
        (.47+.23*next())*(i===0 ? 1 : .72),"ray",i===0 ? back : front));
    }
    return tag("large",shapes);
  }

  function approachPosition(angle,route) {
    const dx=Math.cos(angle), dy=Math.sin(angle);
    const boundary=Math.min(.5/Math.abs(dx),skyAspect*.5/Math.abs(dy));
    const radius=boundary+route*defaultViewWidth;
    return {x:.5+radius*dx,y:.5+radius*dy/skyAspect};
  }

  function smallEncounters(sectors,seed,first) {
    const formations=[];
    for (let sector=0;sector<sectors;sector++) {
      let salt=seed;
      const next=()=>hash(sector,sectors,++salt);
      const angle=tau*(sector+.18+.64*next())/sectors;
      const early=next()<.77;
      const distance=next();
      const route=first ? (early ? 1.37+.40*distance : 2.03+.50*distance)
        : 2.67+1.55*distance;
      const {x,y}=approachPosition(angle,route);
      const direction=tau*next();
      const phase=tau*next();
      const palette=["blue","rose","violet"][Math.floor(next()*3)];
      const style=["knot","ribbon","arc"][Math.floor(next()*3)];
      const depth=depths[Math.floor(next()*depths.length)];
      const size=first ? .129+.076*next() : .126+.121*next();
      formations.push(...tag("small",arrangement(x,y,size,direction,palette,style,
        .77+.23*next(),phase,next(),depth)));
    }
    return formations;
  }

  const entranceComplex={x:5.43,y:.67,size:.43,angle:-.49,phase:2.1,seed:5147};

  function tooClose(a,b) {
    // Use the visible glow footprint, not the conservative raster tile bounds.
    const spacing=.33*defaultViewWidth+.96*(a.size+b.size);
    return Math.hypot(a.x-b.x,skyAspect*(a.y-b.y))<spacing;
  }

  function largeEncounters() {
    const sites=[entranceComplex];
    const sectors=29;
    for (let sector=0;sector<sectors;sector++) {
      let salt=82469;
      const next=()=>hash(sector,sectors,++salt);
      const angle=tau*(sector+.24+.52*next())/sectors;
      // Stagger the distances so crossing the outskirts doesn't follow a single belt.
      const distance=next();
      const route=sector%4===2 ? 3.93+.75*distance : 3.32+.50*distance;
      const site={...approachPosition(angle,route),size:.285+.096*next(),angle:tau*next(),
        phase:tau*next(),seed:82469+sector};
      if (!sites.some(other=>tooClose(site,other))) {
        sites.push(site);
      } else {
        const shifted={...site,...approachPosition(angle,route+.66)};
        if (!sites.some(other=>tooClose(shifted,other))) sites.push(shifted);
      }
    }
    return sites;
  }

  // A connected stretch at the edge uses the compositions from the static reference.
  const entrance = [
    ...tag("small",arrangement(1.40,.56,.236,-.60,"rose","ribbon",1.02,1.3,.83)),
    ...tag("small",arrangement(1.72,.88,.094,.37,"violet","ribbon",.60,5.1,.12)),
    ...arrangement(2.06,.40,.237,.17,"blue","ray",.60,2.4,.15),
    ...tag("small",arrangement(2.91,.73,.318,-.21,"blue","arc",1.02,4.2,.73)),
    feature(2.32,.93,.205,.065,.51,.53,palettes.violet[0],.115,"veil",3.1),
    feature(3.35,.27,.15,.043,-.66,-.43,palettes.blue[1],.19,"ribbon",1.3),
    ...tag("small",arrangement(3.75,.71,.217,-.91,"violet","knot",.77,3.8,.72,.88)),
    feature(3.67,.75,.30,.008,.28,.32,palettes.blue[1],.57,"ray",2.0,.42),
    ...tag("small",arrangement(4.05,.44,.129,-.32,"blue","knot",.39,5.4,.51,.66)),
  ];

  const largeSites=largeEncounters();
  const approach=[
    ...smallEncounters(25,22717,true),
    ...smallEncounters(24,36863,false),
    ...largeSites.flatMap(complexCloud),
  ];
  const approachTiles = new Map();
  for (const shape of [...entrance,...approach]) {
    const left=Math.floor((shape.x-shape.radius)/tileSize);
    const right=Math.floor((shape.x+shape.radius)/tileSize);
    const top=Math.floor((shape.y-shape.radius)/tileSize);
    const bottom=Math.floor((shape.y+shape.radius)/tileSize);
    for(let row=top;row<=bottom;row++) for(let col=left;col<=right;col++) {
      const key=`${col}/${row}/${shape.depth}`;
      if (!approachTiles.has(key)) approachTiles.set(key,[]);
      approachTiles.get(key).push(shape);
    }
  }

  function distantLargeCandidate(col,row) {
    const x=(col+.13+.74*hash(col,row,29150))*cellSize;
    const y=(row+.13+.74*hash(col,row,29151))*cellSize;
    const fromCore=Math.hypot(Math.max(-x,0,x-1),skyAspect*Math.max(-y,0,y-1));
    if (x>.60 && x<6.28 && y>-.72 && y<1.46) return null;
    const priority=hash(col,row,73581);
    if (priority>=.18*smooth(3.20,4.55,fromCore)) return null;
    const site={x,y,priority,size:.29+.16*hash(col,row,85631),
      angle:tau*hash(col,row,85632),phase:tau*hash(col,row,85633),
      seed:Math.floor(hash(col,row,85634)*2147483648)};
    return largeSites.some(other=>tooClose(site,other)) ? null : site;
  }

  function distantLarge(col,row) {
    const site=distantLargeCandidate(col,row);
    if (!site) return null;
    // In a conflict, keep the same winner regardless of which region loads first.
    for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
      if (!dx && !dy) continue;
      const other=distantLargeCandidate(col+dx,row+dy);
      const wins=other && (other.priority<site.priority ||
        (other.priority===site.priority && (dy<0 || (dy===0 && dx<0))));
      if (wins && tooClose(site,other)) return null;
    }
    return site;
  }

  function regionFeatures(col,row) {
    const key=`${col}/${row}`;
    if (regions.has(key)) return regions.get(key);
    let nonce = 29149;
    const next = () => hash(col,row,++nonce);
    const x=(col+.13+.74*next())*cellSize;
    const y=(row+.13+.74*next())*cellSize;
    const formations = [];
    // The test route is part of the same world and has room for its own composition.
    const nearEntrance = x>.60 && x<6.28 && y>-.72 && y<1.46;
    if (!nearEntrance) {
      const density=noise(col*.35,row*.35,78291);
      const angle=tau*next();
      const palette=["rose","blue","violet"][Math.floor(next()*3)];
      const size=.10+.174*next()**1.32;
      const morphology=next();
      const style=density<.34 ? "ray" : morphology<.36 ? "ribbon" : morphology<.68 ? "arc" : "knot";
      const depth=depths[Math.floor(next()*depths.length)];
      const strength=style==="ray" ? .33+.26*next() : .71+.34*next();
      const occurrence=next();
      const fromCore=Math.hypot(Math.max(-x,0,x-1),skyAspect*Math.max(-y,0,y-1));
      const deep=smooth(2.60,4.45,fromCore);
      const large=distantLarge(col,row);
      if (large) formations.push(...complexCloud(large));
      if (!large && occurrence<.32+.54*density+.12*deep) {
        const shapes=arrangement(x,y,size,angle,palette,style,strength,tau*next(),next(),depth);
        formations.push(...(style==="ray" ? shapes : tag("small",shapes)));
        if (style!=="ray" && density>.55) {
          const motion=.27+.36*next();
          formations.push(...arrangement(x+Math.cos(angle)*motion,y+Math.sin(angle)*motion,
            size*(.32+.25*next()),angle+.25,palette,"ribbon",strength*.54,tau*next(),.13,depth));
        }
        if (style!=="ray" && next()<.26) {
          const front = depth===.42 ? .88 : .42;
          formations.push(feature(x+size*.24,y-size*.17,size*.98,size*.035,angle+.86,
            -.31,palettes[palette][2],strength*.4,"ray",tau*next(),front));
        }
      }
      // A low-contrast veil can brush the edge of a view inside a quiet stretch.
      const offset=next()>.50 ? 1 : -1;
      formations.push(feature(x+offset*.32,y-offset*.26,.34+.21*next(),.065+.06*next(),
        angle+.22,.50,palettes[palette][1],.09+.13*next(),"veil",tau*next()));
    }
    regions.set(key,formations);
    if (regions.size>180) regions.delete(regions.keys().next().value);
    return formations;
  }

  function nearby(col,row,depth) {
    const left=col*tileSize, top=row*tileSize;
    const baseCol=Math.floor(left/cellSize), baseRow=Math.floor(top/cellSize);
    const visible = shape => shape.depth===depth && shape.x+shape.radius>left && shape.x-shape.radius<left+tileSize &&
      shape.y+shape.radius>top && shape.y-shape.radius<top+tileSize;
    const result = [...(approachTiles.get(`${col}/${row}/${depth}`) ?? [])];
    for (let dy=-2;dy<=2;dy++) for (let dx=-2;dx<=2;dx++) {
      result.push(...regionFeatures(baseCol+dx,baseRow+dy).filter(visible));
    }
    return result;
  }

  function prepared(shapes,phase) {
    return shapes.map(shape=>{
      const {travel,bend,length,breadth,taper}=skyDustMotion(phase,shape.phase);
      const response=shape.kind==="ray" ? .48 : .76;
      return {
        ...shape,travel,bend,
        stretch:1+response*(length-1),breadth:1+response*(breadth-1),taper:response*taper,
        shift:response*(.62*travel+.36*bend),
      };
    });
  }

  function thinDust(x,y,edge,rgb) {
    const corridor = x*.71+y*.70;
    const transverse = y*.71-x*.70;
    const drift = noise(corridor*.91,transverse*1.12,20711);
    const strands = noise(corridor*2.7,(transverse+.21*drift)*14.4,10973);
    const density = noise(x*2.1,y*2.1,7411);
    const light = edge*(.34+5.0*smooth(.28,.77,strands)*(.45+.55*density));
    const tint = noise(x*.64,y*.64,20963);
    rgb[0] = light*(.57+.39*tint);
    rgb[1] = light*(.46-.18*tint);
    rgb[2] = light*(.98-.15*tint);
  }

  function colorAt(x,y,shapes,rgb,depth,includeVeil=true) {
    rgb[0]=rgb[1]=rgb[2]=0;
    const edge=smooth(.018,.19,outside(x,y));
    if (!edge) return;
    if (depth===.66 && includeVeil) thinDust(x,y,edge,rgb);
    for (const shape of shapes) {
      const dx=x-shape.x,dy=y-shape.y;
      if (Math.abs(dx)>shape.radius || Math.abs(dy)>shape.radius) continue;
      const rawAlong=(dx*shape.cos+dy*shape.sin)/shape.length;
      const along=rawAlong/shape.stretch;
      const localBreadth=Math.max(.52,shape.breadth+shape.taper*Math.sin(rawAlong*2.8));
      const across=(dy*shape.cos-dx*shape.sin)/(shape.width*localBreadth);
      const distance=Math.abs(along);
      if (distance>=1.88) continue;
      const curl=shape.shift*Math.sin(3.9*along+shape.phase)*Math.min(1,Math.abs(across)+.14);
      const bend=shape.kind==="knot" ? curl*.38 : shape.bend*(along*along-.15)+curl;
      const ridge=across-bend;
      if (Math.abs(ridge)>3.4) continue;
      const tip=1-smooth(1.27,1.88,distance);
      const alongFade=Math.exp(-1.60*along*along)*tip;
      const flowX=shape.travel*.034*Math.sin(ridge*14+along*8)+shape.bend*.022*Math.cos(ridge*17);
      const flowY=shape.travel*.025*Math.cos(along*14-ridge*6)+shape.bend*.017*Math.sin(along*21);
      const grainX=along+flowX,grainY=ridge+flowY;
      // Noise follows each formation's flow. It only modulates an existing envelope.
      const broad=noise(along*4.4+shape.phase,ridge*1.65+shape.phase,6119);
      const fine=noise(grainX*13.4+grainY*.47,grainY*6.1+shape.phase,8731);
      const threads=noise(grainX*19.7-grainY*.65,grainY*11.3+shape.phase,41903);

      let density;
      if (shape.kind==="ray") {
        const path=ridge-.13*Math.sin(along*3.4)-.16*(fine-.5);
        const width=.55+.47*Math.exp(-3.4*(along+.18)**2);
        density=(.28*Math.exp(-.59*(path/width)**2)+.5*Math.exp(-4.4*(path/width)**2))
          *(.63+.27*broad+.10*fine);
      } else if (shape.kind==="knot") {
        const path=ridge-.57*(broad-.5)-.20*Math.sin(2.3*along+shape.phase);
        const lobe=Math.exp(-1.30*path*path);
        const margin=Math.exp(-.69*(path+.35)**2);
        density=(.7*lobe+.30*margin)*(.33+.49*broad+.14*fine+.04*threads);
      } else if (shape.kind==="arc") {
        const path=ridge-(broad-.5)*.51;
        const rim=Math.exp(-2.2*(path-.34)**2);
        const mist=Math.exp(-.72*(path+.23)**2);
        const drift=.20*Math.sin(5.1*along+shape.phase)+.10*Math.sin(along*11+shape.phase);
        const ridgeA=Math.exp(-22*(path-.62-drift)**2)*smooth(.24,.80,fine);
        const ridgeB=Math.exp(-34*(path-.11+.65*drift)**2)*smooth(.34,.83,threads);
        density=(.53*rim+.25*mist)*(.43+.41*broad+.12*fine+.04*threads)
          + .18*ridgeA+.13*ridgeB;
      } else if (shape.kind==="ribbon") {
        const path=ridge-.34*Math.sin(3.2*along+shape.phase)-(broad-.5)*.72;
        const taper=.64+.30*Math.cos(2.1*along+.24);
        const body=Math.exp(-1.48*(path/taper)**2);
        const wisps=Math.exp(-.8*(path+.43)**2);
        const branch=.52+.30*Math.sin(along*4.8+shape.phase);
        const filament=Math.exp(-26*(path-branch)**2)*smooth(.33,.79,.51*fine+.49*threads);
        density=(.76*body+.19*wisps)*(.35+.42*broad+.17*fine+.06*threads)+.17*filament;
      } else {
        const path=ridge-(broad-.5)*.37;
        density=Math.exp(-.87*path*path)*(.56+.36*broad+.08*fine);
      }
      const amount=density*alongFade*shape.strength*edge;
      const {color}=shape;
      if (Array.isArray(color[0])) {
        const coordinate=2*smooth(-1.25,1.25,along+.23*across+.19*(broad-.5));
        const first=coordinate<1 ? 0 : 1;
        const weight=coordinate-first;
        for (let channel=0;channel<3;channel++) {
          rgb[channel]+=(color[first][channel]*(1-weight)+color[first+1][channel]*weight)*amount;
        }
      } else {
        for (let channel=0;channel<3;channel++) rgb[channel]+=color[channel]*amount;
      }
    }
  }

  function rasterTile(col,row,frame,quality,depth) {
    const x = col*tileSize;
    const y = row*tileSize;
    if (x>=0 && y>=0 && x+tileSize<=1 && y+tileSize<=1) return null;
    const shapes = prepared(nearby(col,row,depth),frame*tau/frameCount);
    if (!shapes.length && depth!==.66) return null;

    // One texel on either side lets bilinear filtering cross tile edges.
    const size = quality+2;
    const pixels = new Uint8ClampedArray(size*size*4);
    const rgb = [0,0,0];
    for (let j=0;j<size;j++) for (let i=0;i<size;i++) {
      colorAt(x+(i-.5)*tileSize/quality,y+(j-.5)*tileSize/quality,shapes,rgb,depth);
      const peak = Math.max(...rgb);
      if (peak<.25) continue;
      const index=(j*size+i)*4;
      for (let channel=0;channel<3;channel++) pixels[index+channel]=255*rgb[channel]/peak;
      pixels[index+3]=peak;
    }
    return {pixels,size};
  }

  function getTile(col,row,frame,quality,depth,priority) {
    const key = `${col}/${row}/${frame}/${quality}/${depth}`;
    if (tiles.has(key)) return tiles.get(key);
    if (worker) {
      if (active!==key) {
        const job=waiting.get(key);
        if (job) {
          job.updated=performance.now();
          job.priority=Math.min(job.priority,priority);
        } else {
          waiting.set(key,{key,col,row,frame,quality,depth,priority,updated:performance.now()});
        }
      }
      return undefined;
    }
    const raster = rasterTile(col,row,frame,quality,depth);
    let tile=null;
    if (raster) {
      tile=document.createElement("canvas");
      tile.width=tile.height=raster.size;
      tile.getContext("2d").putImageData(new ImageData(raster.pixels,raster.size,raster.size),0,0);
    }
    cache(key,tile);
    return tile;
  }

  function fallbackTile(col,row,frame,quality,depth) {
    for (let step=0;step<frameCount;step++) {
      const alternative=(frame+frameCount-step)%frameCount;
      const tile=tiles.get(`${col}/${row}/${alternative}/${quality}/${depth}`);
      if (tile) return tile;
      if (quality!==resolution) {
        const smaller=tiles.get(`${col}/${row}/${alternative}/${resolution}/${depth}`);
        if (smaller) return smaller;
      }
    }
    return null;
  }

  function animation(seconds) {
    const step = Math.max(0,seconds)/frameSeconds;
    const index = Math.floor(step);
    return {first:index%frameCount,next:(index+1)%frameCount,blend:(1-Math.cos(Math.PI*(step-index)))/2};
  }

  function draw(context,bounds,viewport,seconds,depth) {
    if (bounds.left>=0 && bounds.top>=0 && bounds.right<=1 && bounds.bottom<=1) return;
    const {first,next,blend}=animation(seconds);
    const projectedPixels=tileSize*viewport.width*Math.abs(context.getTransform().a);
    const quality=projectedPixels>610 ? resolution*2 : resolution;
    context.save();
    context.globalCompositeOperation="lighter";
    for (let row=Math.floor(bounds.top/tileSize);row<bounds.bottom/tileSize;row++) {
      for (let col=Math.floor(bounds.left/tileSize);col<bounds.right/tileSize;col++) {
        const width=tileSize*viewport.width;
        const height=tileSize*viewport.height;
        const left=viewport.x+col*width;
        const top=viewport.y+row*height;
        const priority = Math.hypot((col+.5)*tileSize-(bounds.left+bounds.right)/2,
          (row+.5)*tileSize-(bounds.top+bounds.bottom)/2);
        let older=getTile(col,row,first,quality,depth,priority);
        let newer=blend>.002 ? getTile(col,row,next,quality,depth,priority+.3) : undefined;
        if (older===undefined && newer===undefined) older=fallbackTile(col,row,first,quality,depth);
        if (!older && !newer) continue;
        const drawFrame=(tile,weight)=>{
          if (!tile || weight<.002) return;
          const samples=tile.width-2;
          context.globalAlpha=weight;
          context.drawImage(tile,left-width/samples,top-height/samples,width*(1+2/samples),height*(1+2/samples));
        };
        context.save();
        context.beginPath();
        context.rect(left,top,width,height);
        context.clip();
        if (older && newer) {
          drawFrame(older,1-blend);
          drawFrame(newer,blend);
        } else drawFrame(older || newer,1);
        context.restore();
      }
    }
    context.restore();
    sendNext();
  }

  function sampler(seconds,depth,category) {
    const {first,next,blend}=animation(seconds);
    const jobs=new Map();
    const before=[0,0,0], after=[0,0,0];
    return (x,y)=>{
      if (!outside(x,y)) return transparent;
      const col=Math.floor(x/tileSize),row=Math.floor(y/tileSize);
      const key=`${col}/${row}`;
      if (!jobs.has(key)) {
        const nearbyShapes=nearby(col,row,depth);
        const shapes=category ? nearbyShapes.filter(shape=>shape.category===category) : nearbyShapes;
        jobs.set(key,[prepared(shapes,first*tau/frameCount),prepared(shapes,next*tau/frameCount)]);
      }
      const [from,to]=jobs.get(key);
      colorAt(x,y,from,before,depth,!category);
      if (blend===0) return [...before];
      colorAt(x,y,to,after,depth,!category);
      return before.map((channel,index)=>channel*(1-blend)+after[index]*blend);
    };
  }

  return {depths,draw,sampler,rasterTile,get revision() { return revision; },
    get staticRevision() { return staticRevision; }};
}
