const plus = (a,b,t=1) => a.map((v,i) => v+t*b[i]);
const sub = (a,b) => a.map((v,i) => v-b[i]);
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = a => a.map(v => v/(Math.hypot(...a)||1));
const axes = [[1,0,0],[0,1,0],[0,0,1]];
const position = l => [l.x,l.y,l.z];

export function spotGeometry(light) {
  const origin = position(light), target = [light.aimX,light.aimY,light.aimZ];
  const offset = sub(target,origin), distance = Math.hypot(...offset);
  const axis = distance > .001 ? unit(offset) : [0,0,-1];
  const length = Math.max(.03, distance);
  const halfAngle = light.cone * Math.PI / 360;
  return {origin, axis, center:plus(origin,axis,length), length, halfAngle};
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS("http://www.w3.org/2000/svg",tag);
  for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
  return node;
}
function circle(center,a,b,r) {
  return Array.from({length:33},(_,i) => {
    const t = i*Math.PI/16;
    return plus(plus(center,a,r*Math.cos(t)),b,r*Math.sin(t));
  });
}
function projectedPath(project, points) {
  let pen = false, path = "";
  for (const p of points) {
    const v = project(p);
    if (v) path += (pen ? "L" : "M")+v.x.toFixed(1)+" "+v.y.toFixed(1);
    pen = !!v;
  }
  return path;
}
function setPoint(node, point) {
  node.style.display = point ? "" : "none";
  if (point) node.setAttribute("transform","translate("+point.x+" "+point.y+")");
}
function makeHandle(role,label,shape) {
  const group=svg("g",{"data-handle":role,role:"button","aria-label":label});
  group.style.pointerEvents="all";
  group.style.cursor="grab";
  const title=svg("title");
  title.textContent=label;
  group.append(title,svg("circle",{r:11,fill:"transparent",stroke:"none"}),shape);
  return group;
}

export function setupGizmos(panel, getSelected, select, refresh) {
  const stage = panel.renderer.canvas.parentElement;
  const overlay = svg("svg",{id:"light-gizmos","aria-label":"Scene light controls"});
  overlay.style.cssText="position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;z-index:2;touch-action:none;";
  const style=svg("style");
  style.textContent='#stage:not([data-mode="scene"]) > #light-gizmos{display:none} #light-gizmos[data-placing="true"] [data-handle]{pointer-events:none!important}';
  const content=svg("g",{"stroke-linecap":"round","stroke-linejoin":"round",fill:"none"});
  overlay.append(style,content);
  stage.append(overlay);
  panel.overlay=overlay;
  const shown=new Map();
  let drag=null;

  function make(light) {
    const group=svg("g",{"data-light-id":light.id});
    const wire=svg("path",{"stroke-width":1.15});
    wire.style.filter="drop-shadow(0 1px 1px #111)";
    const center=makeHandle("move","Select or drag light "+light.id,
      svg("path",{d:"M-5 0H5M0-5V5",stroke:"#fff","stroke-width":2}));
    center.setAttribute("tabindex","0");
    const halo=svg("circle",{r:7,"stroke-width":1.5,fill:"#16181c"});
    center.insertBefore(halo,center.lastChild);
    const aim=makeHandle("aim","Drag spotlight aim",svg("path",{
      d:"M-5 0L0-5 5 0 0 5Z",fill:"#17191a",stroke:"#ffe6bf","stroke-width":1.8}));
    const cone=makeHandle("cone","Drag beam angle",svg("rect",{
      x:-3.5,y:-3.5,width:7,height:7,fill:"#ffcb86",stroke:"#342214","stroke-width":1}));
    const arrows=axes.map((_,i)=>{
      const group=svg("g",{"data-handle":"axis-"+i,stroke:["#ed806f","#97cf9e","#8bbbe9"][i]});
      group.style.pointerEvents="stroke";
      group.style.cursor="grab";
      const hit=svg("path",{stroke:"transparent","stroke-width":12});
      const line=svg("path",{"stroke-width":1.7});
      const label=svg("text",{fill:group.getAttribute("stroke"),stroke:"none","font-size":9,"font-family":"ui-monospace, monospace","text-anchor":"middle","pointer-events":"none"});
      label.textContent="XYZ"[i];
      const title=svg("title");title.textContent="Move along "+"XYZ"[i];
      group.append(title,hit,line,label);
      return {group,hit,line,label};
    });
    group.append(wire,...arrows.map(a=>a.group),aim,cone,center);
    content.append(group);
    return {group,wire,center,aim,cone,arrows};
  }
  function draw() {
    const frame=panel.renderer.cameraFrame();
    if (!frame) return;
    const selected=getSelected(), lights=panel.lights;
    for (const [light,item] of shown) if (!lights.includes(light)) {
      item.group.remove();shown.delete(light);
    }
    for (const light of lights) {
      if (!shown.has(light)) shown.set(light,make(light));
      const item=shown.get(light), active=light===selected;
      const origin=position(light), p=frame.project(origin);
      const isSpot=light.type==="spot";
      let extent=.35, outline="", aim=null, knob=null;
      if (p) {
        const centerRay=frame.ray(frame.rect.left+p.x,frame.rect.top+p.y);
        const rightRay=frame.ray(frame.rect.left+p.x+40,frame.rect.top+p.y);
        extent=Math.hypot(...sub(plus(rightRay.origin,rightRay.direction,p.depth),
          plus(centerRay.origin,centerRay.direction,p.depth)));
      }
      if (isSpot) {
        const {axis,center,length,halfAngle}=spotGeometry(light);
        const a=unit(cross(axis,Math.abs(axis[1])<.9 ? axes[1] : axes[0])), b=cross(axis,a);
        const rim=circle(center,a,b,length*Math.tan(halfAngle));
        outline=projectedPath(frame.project,rim);
        for(const i of [0,8,16,24]) outline+=projectedPath(frame.project,[origin,rim[i]]);
        if(active) {
          aim=frame.project(center);
          if(aim) {
            const candidates=rim.map(frame.project).filter(Boolean);
            knob=candidates.reduce((best,v)=>!best||Math.hypot(v.x-aim.x,v.y-aim.y)>Math.hypot(best.x-aim.x,best.y-aim.y)?v:best,null);
          }
        }
      } else if(p) {
        for (let i=0;i<3;i++) outline+=projectedPath(frame.project,circle(origin,axes[i],axes[(i+1)%3],extent*.35));
      }
      item.wire.setAttribute("d",outline);
      item.group.setAttribute("stroke",light.color);
      item.wire.setAttribute("opacity",active?".92":".50");
      item.center.setAttribute("aria-pressed",String(active));
      setPoint(item.center,p);setPoint(item.aim,aim);setPoint(item.cone,knob);
      item.arrows.forEach(({group,hit,line,label},i)=>{
        const end=p&&active ? frame.project(plus(origin,axes[i],extent)) : null;
        const dx=end?end.x-p.x:0, dy=end?end.y-p.y:0, len=Math.hypot(dx,dy);
        group.style.display=len>=12?"":"none";
        if(len<12)return;
        const x=dx/len,y=dy/len;
        const d="M"+p.x+" "+p.y+"L"+end.x+" "+end.y;
        hit.setAttribute("d",d);
        line.setAttribute("d",d+"m"+(-5*x+2.5*y)+" "+(-5*y-2.5*x)+"L"+end.x+" "+end.y+"l"+(-5*x-2.5*y)+" "+(-5*y+2.5*x));
        label.setAttribute("x",end.x+8*x);
        label.setAttribute("y",end.y+8*y+3);
      });
    }
  }
  function refreshView() {
    refresh(); panel.schedule();
  }
  overlay.addEventListener("keydown",event=>{
    const id=event.target.closest("[data-light-id]")?.getAttribute("data-light-id");
    if(id && (event.key==="Enter" || event.key===" ")) {
      event.preventDefault();
      select(panel.lights.find(l=>l.id===Number(id)));refreshView();
    }
  });
  overlay.addEventListener("pointerdown",event=>{
    if(event.button!==0 || !event.isPrimary || drag) return;
    const handle=event.target.closest("[data-handle]");
    if(!handle) return;
    const light=panel.lights.find(l=>String(l.id)===handle.closest("[data-light-id]").dataset.lightId);
    if(!light) return;
    event.preventDefault();event.stopPropagation();
    stage.dispatchEvent(new CustomEvent("lightdragstart",{bubbles:true}));
    select(light);
    const role=handle.dataset.handle, frame=panel.renderer.cameraFrame();
    const start=role==="aim" ? [light.aimX,light.aimY,light.aimZ] : position(light);
    const projected=frame.project(start);
    if(!projected){refreshView();return;}
    const ray=frame.ray(event.clientX,event.clientY);
    drag={id:event.pointerId,light,role,frame,start,depth:projected.depth,ray,
      startX:event.clientX,startY:event.clientY, angle:light.cone};
    if(role==="cone") drag.spot=spotGeometry(light);
    overlay.setPointerCapture(event.pointerId);refreshView();
  });
  overlay.addEventListener("pointermove",event=>{
    if(!drag || drag.id!==event.pointerId) return;
    event.preventDefault();
    const {light,role,frame,start,depth}=drag;
    const ray=frame.ray(event.clientX,event.clientY);
    if(role==="cone") {
      const {axis,center,length}=drag.spot, denom=dot(ray.direction,axis);
      const t=dot(sub(center,ray.origin),axis)/denom;
      let degrees;
      if(Math.abs(denom)>.02 && t>0) {
        const radius=Math.hypot(...sub(plus(ray.origin,ray.direction,t),center));
        degrees=Math.atan2(radius,length)*360/Math.PI;
      } else {
        const target=frame.project(center);
        if(!target) return;
        const cx=frame.rect.left+target.x, cy=frame.rect.top+target.y;
        const ratio=Math.hypot(event.clientX-cx,event.clientY-cy)/Math.max(1,Math.hypot(drag.startX-cx,drag.startY-cy));
        degrees=Math.atan(Math.tan(drag.angle*Math.PI/360)*ratio)*360/Math.PI;
      }
      light.cone=Math.max(8,Math.min(140,degrees));
    } else {
      let next;
      if(role.startsWith("axis-")) {
        const a=axes[Number(role.slice(-1))];
        const along=r=>{
          const v=sub(r.origin,start), ad=dot(a,r.direction), dd=dot(r.direction,r.direction);
          return (dot(a,v)*dd-dot(v,r.direction)*ad)/Math.max(.00001,dd-ad*ad);
        };
        next=plus(start,a,along(ray)-along(drag.ray));
      } else {
        const delta=sub(plus(ray.origin,ray.direction,depth),plus(drag.ray.origin,drag.ray.direction,depth));
        next=plus(start,delta);
      }
      if(role==="aim") [light.aimX,light.aimY,light.aimZ]=next;
      else [light.x,light.y,light.z]=next;
    }
    refreshView();
  });
  const finish=event=>{if(drag && drag.id===event.pointerId) drag=null;};
  overlay.addEventListener("pointerup",finish);
  overlay.addEventListener("pointercancel",finish);
  overlay.addEventListener("lostpointercapture",finish);
  return draw;
}
