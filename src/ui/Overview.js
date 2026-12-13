import { icon } from './Icons.js';
import { addDays } from '../core/TrainingSchedule.js';
import { muscleVolume, checkedByMuscle } from '../core/TrainingStats.js';

const key = 'hv3_overview_v1';
const names = ['Today','Frequency','Training days','Muscle volume','Norwegian 4×4'];
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const dateLabel = date => new Date(date+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short'});
const label = (title, hint) => `<span><b>${escape(title)}</b><small>${escape(hint)}</small></span>`;
const tile = (action,html,style='') => `<button class="ov-tile ${style}" data-action="${action}">${html}</button>`;

export class Overview {
    constructor(root,engine,agenda) {
        Object.assign(this,{root,engine,agenda,index:0});
        const prefs = engine.storage.getLightState(key);
        const ids = names.map((_,i)=>i);
        this.order = Array.isArray(prefs?.order) && prefs.order.length===ids.length && ids.every(i=>prefs.order.includes(i)) ? prefs.order : ids;
        this.hidden = new Set(ids.filter(i=>prefs?.hidden?.includes?.(i)));
        this.stack = prefs?.stack === true;
        root.addEventListener('click', event=>{
            const button=event.target.closest('[data-action]');
            if(button)this.act(button.dataset.action);
        });
    }

    act(action) {
        const [type,id] = action.split(':');
        const i=Number(id);
        if(type==='resume') this.agenda.dispatchEvent(new CustomEvent('agenda:open-workout',{detail:{day:this.todayGym ?? this.engine.state.activeDay}}));
        if(type==='agenda') document.getElementById('agenda-home-btn').click();
        if(type==='period'){
            this.shortWindow=!this.shortWindow;
            this.render();
            this.root.querySelector('[data-action=period]').focus({preventScroll:true});
        }
        if(type==='history') document.getElementById('history-btn').click();
        if(type==='date') this.root.querySelector('.ov-date').textContent=this.dates[i];
        if(type==='step'){
            this.index=(this.index+i+this.track.children.length)%this.track.children.length;
            this.restore(true);
        }
        if(type==='edit'){
            this.editing=!this.editing;
            this.render();
            this.root.querySelector('[data-action=edit]').focus({preventScroll:true});
        }
        if(['hide','up','down','size'].includes(type)){
            if(type==='hide') this.hidden.has(i)?this.hidden.delete(i):this.hidden.add(i);
            if(type==='size')this.stack=!this.stack;
            if(type==='up'||type==='down'){
                const pos=this.order.indexOf(i);
                this.order.splice(pos+(type==='up'?-1:1),0,this.order.splice(pos,1)[0]);
            }
            const ok=this.engine.storage.setLightState(key,{order:this.order,hidden:[...this.hidden],stack:this.stack});
            this.render();
            if(!ok)this.root.querySelector('output').textContent='Layout changed for this session only.';
            this.root.querySelector(`[data-action="${action}"]`)?.focus({preventScroll:true});
        }
    }

    restore(animate=false){
        if(!this.track?.clientWidth)return;
        const left=this.index*this.track.clientWidth;
        if(animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
            this.track.scrollTo({left,behavior:'smooth'});
        else this.track.scrollLeft=left;
        this.markPage();
    }

    markPage(){
        const dots=this.root.querySelector('.ov-pages');
        if(!dots)return;
        Array.from(dots.children).forEach((dot,i)=>dot.classList.toggle('current',i===this.index));
    }

    render(){
        const {engine,root}=this;
        if(!engine.protocolData?.length || !engine.state.schedule)return;
        if(this.editing){
            root.innerHTML='<button data-action="edit">Done</button><output></output>'+this.order.map((id,i)=>
                `<section class="ov-tile"><b>${names[id]}</b><div>
                <button data-action="hide:${id}">${this.hidden.has(id)?'Show':'Hide'}</button>
                ${id===1?`<button data-action="size:1">${this.stack?'Pair':'Stack'}</button>`:''}
                <button aria-label="Move ${names[id]} up" data-action="up:${id}" ${i?'':'disabled'}>${icon('next','up')}</button>
                <button aria-label="Move ${names[id]} down" data-action="down:${id}" ${i===names.length-1?'disabled':''}>${icon('next','down')}</button></div></section>`).join('');
            return;
        }
        const today=engine.storage.getDateKey();
        const view=engine.getScheduleView(addDays(today,-27));
        const entries=view.entries.filter(e=>e.date===today);
        const current=entries.find(e=>e.status==='started') || entries.find(e=>e.kind!=='rest' && e.status==='planned')
            || entries.find(e=>e.kind!=='rest') || entries[0];
        this.todayGym=current?.kind==='gym' ? current.day : undefined;
        const active=this.todayGym ?? engine.state.activeDay;
        const {completed,total}=engine.getCompletionSummary(active);
        const recent=view.averages[this.shortWindow?0:1];
        const stats={logs:engine.logs,workouts:engine.summaries};
        const checked=checkedByMuscle(stats,engine.exerciseLibrary,today,28);
        const sets=muscleVolume(stats,engine.exerciseLibrary,today,28);
        const muscles=[...new Set(['chest',...sets.map(r=>r.muscle),...checked.map(r=>r.muscle),
            ...Object.values(engine.exerciseLibrary).map(e=>e.sequencing?.primary).filter(Boolean)])];
        const slides=muscles.map(m=>{
            const row=sets.find(r=>r.muscle===m);
            const checks=checked.find(r=>r.muscle===m)?.current||0;
            const name=m.replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
            return tile('history',label(name,`Working sets · 28 days · ${checks} checked`)+`<strong>${row?.current||'—'}</strong>`);
        });
        const nextRun=view.entries.filter(e=>e.kind==='run'&&e.date>=today&&e.status==='planned').sort((a,b)=>a.date.localeCompare(b.date))[0];
        const metric=(kind,title)=>tile('history',`<span class="ov-count"><strong>${recent[kind].count}</strong>${icon(kind)}</span>`+label(title,recent[kind].perWeek.toFixed(1)+' per week'),'ov-metric');
        this.dates=[];
        const dots=Array.from({length:28},(_,i)=>{
            const date=addDays(today,i-27);
            const entries=view.entries.filter(e=>e.date===date&&e.status==='completed'&&(e.kind==='gym'||e.kind==='run'||e.extraRun));
            const gym=entries.some(e=>e.kind==='gym'),run=entries.some(e=>e.kind==='run'||e.extraRun);
            const desc=dateLabel(date)+' · '+(entries.map(e=>e.title||e.kind).join(', ')||'No recorded session');
            this.dates.push(desc);
            return `<button data-action="date:${i}" aria-label="${escape(desc).replaceAll('"','&quot;')}"><i aria-hidden="true" class="ov-dot ${gym?'gym':''} ${run?'run':''}"></i></button>`;
        });
        const cards=[
            current?.kind!=='gym' || current.status==='completed' ?
                tile('agenda',label(current?.recovery?'Recovery':current?.kind==='rest'?'Rest':current?.title||'Available',
                    current?.status==='completed'?'Completed today':current?.streakBreak?'Three-day training limit':current?.recovery?'Day after running':'Today')+
                    (current?.kind==='run'?icon('run'):'')+icon('next'),'ov-next') :
            tile('resume',(completed ? `<svg class="ov-progress" aria-hidden="true" viewBox="0 0 40 40"><circle cx="20" cy="20" r="17"/><circle cx="20" cy="20" r="17" pathLength="100" stroke-dasharray="${total ? 100*completed/total : 0} 100"/></svg>` : '')+label(current.title || engine.protocolData[active].title,`${completed} of ${total} completed`)+`<b>${completed===total?'Review':completed?'Resume':'Open'}${icon('next')}</b>`,'ov-next'),
            `<section><button class="ov-period" data-action="period" aria-label="Change frequency period, last ${this.shortWindow?14:28} days">Last ${this.shortWindow?14:28} days ${icon('swap')}</button><div class="ov-pair ${this.stack?'stacked':''}">${metric('gym','Gym sessions')}${metric('run','Runs')}</div></section>`,
            `<section class="ov-tile"><b>Training days</b>
                <small class="ov-legend">Last 28 days
                    <span><i aria-hidden="true" class="ov-dot gym"></i>Gym</span>
                    <span><i aria-hidden="true" class="ov-dot run"></i>Run</span>
                    <span><i aria-hidden="true" class="ov-dot gym run"></i>Both</span>
                </small>
                <div class="ov-dots">${dots.join('')}</div><output class="ov-date">Tap a day for details</output></section>`,
            `<section class="ov-tile ov-volume"><button data-action="step:-1" aria-label="Previous muscle">${icon('next','back')}</button><div class="ov-track">${slides.join('')}</div><button data-action="step:1" aria-label="Next muscle">${icon('next')}</button><span class="ov-pages" aria-hidden="true">${slides.map((_,i)=>`<i class="${i===this.index?'current':''}"></i>`).join('')}</span></section>`,
            tile('agenda',label('Norwegian 4×4',nextRun?dateLabel(nextRun.date):'View schedule')+icon('run')+icon('next'),'ov-run')
        ];
        root.innerHTML=this.order.filter(i=>!this.hidden.has(i)).map(i=>cards[i]).join('')+'<button data-action="edit">Customize Home</button>';
        this.track=root.querySelector('.ov-track');
        if(this.track){
            this.index%=muscles.length;
            const track=this.track;
            track.onscroll=()=>{
                if(track!==this.track || !track.clientWidth)return;
                this.index=Math.max(0,Math.min(slides.length-1,Math.round(track.scrollLeft/track.clientWidth)));
                this.markPage();
            };
            this.restore();
        }
    }
}
