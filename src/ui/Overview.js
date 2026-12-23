import { recoveryHint } from './PhoneGarmin.js';
import { icon } from './Icons.js';
import { addDays } from '../core/TrainingSchedule.js';
import { muscleSummary } from '../core/TrainingStats.js';
import { setReference, setProgress } from '../core/SetRecord.js';

const key = 'hv3_overview_v1';
const names = ['Today','Frequency','Training days','Muscle volume','Norwegian 4×4'];
const escape = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const dateLabel = date => new Date(date+'T12:00:00').toLocaleDateString(undefined,{weekday:'short',day:'numeric',month:'short'});
const label = (title, hint) => `<span><b>${escape(title)}</b><small>${escape(hint)}</small></span>`;
const tile = (action,html,style='') => `<button class="ov-tile ${style}" data-action="${action}">${html}</button>`;

export function runContext(view, run) {
    const {lastRunDate,dueDate,latestDate,conflict} = view.planning || {};
    const short = date => new Date(date+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric'});
    const lines = [run ? dateLabel(run.date) : 'View schedule'];
    if (lastRunDate) {
        lines.push(`Last 4×4 · ${short(lastRunDate)}`,`Target ${short(dueDate)} · priority by ${short(latestDate)}`);
        if (conflict) lines.push('Plan falls outside this window');
    } else lines.push((run?.source === 'planner' ? 'Suggested' : 'Planned') + ' · no recorded 4×4 yet');
    const recovery = run && view.entries.find(e => e.recovery && e.runId === run.id);
    if (recovery) {
        const weekday = new Date(recovery.date+'T12:00:00').toLocaleDateString(undefined,{weekday:'long'});
        lines.push(recovery.recurring ? `Recovery overlaps ${weekday} Rest` : `Recovery · ${weekday}`);
    }
    return lines.join('\n');
}

export function workoutTile(engine, day) {
    const workout = engine.protocolData[day];
    const {completed,total,label:status,hint,skipped,isFinished} = engine.getCompletionSummary(day);
    const logs = engine.logs.filter(log => log.session_id === `${engine.cycleId}:${day}` && log.sets.length);
    const started = completed > 0 || logs.length > 0;
    const next = workout.exercises[engine.resumeSlot(day)];
    const resume = started && Boolean(next);
    const action = !next ? 'Review' : resume ? 'Resume' : 'Open';
    const progress = completed ? `<svg class="ov-progress" aria-hidden="true" viewBox="0 0 40 40"><circle cx="20" cy="20" r="17"/><circle cx="20" cy="20" r="17" pathLength="100" stroke-dasharray="${100*completed/total} 100"/></svg>` : '';
    const count = isFinished ? 'Counted · editable today' : started || skipped ? hint : '';
    let upNext = '';
    if (resume) {
        const sets = logs.find(log => log.exercise_id === next._exerciseId)?.sets || [];
        const { type } = setReference(engine,next._exerciseId,sets,undefined,day);
        upNext = `${next.name} · ${setProgress(sets, next.sets, type).next}`;
    }
    const lines = [status,count,upNext].filter(Boolean).map(line => `<small>${escape(line)}</small>`).join('');
    return tile(`${resume ? 'resume' : 'open'}:${day}`, progress + `<span><b>${escape(workout.title)}</b>${lines}</span>`
        + `<b>${action}${icon('next')}</b>`, 'ov-next');
}

export class Overview {
    constructor(root,engine,agenda) {
        Object.assign(this,{root,engine,agenda,index:0});
        window.addEventListener('garmin:recovery', () => {
            if (!this.editing && document.body.dataset.view === 'home') this.render();
        });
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
        if(type==='resume' || type==='open') this.agenda.dispatchEvent(new CustomEvent('agenda:open-workout',
            {detail:{day:i, cycleId:this.engine.cycleId, resume:type==='resume'}}));
        if(type==='restore') window.dispatchEvent(new CustomEvent('history:restore'));
        if(type==='backfill') {
            document.getElementById('agenda-home-btn').click();
            this.agenda.dispatchEvent(new CustomEvent('agenda:backfill'));
        }
        if(type==='agenda') {
            if (id) this.agenda.dispatchEvent(new CustomEvent('agenda:date',{detail:id}));
            else document.getElementById('agenda-home-btn').click();
        }
        if(type==='period'){
            this.shortWindow=!this.shortWindow;
            this.render();
            this.root.querySelector('[data-action=period]').focus({preventScroll:true});
        }
        if(type==='volume') window.dispatchEvent(new CustomEvent('history:volume', {detail:id}));
        if(type==='records' || type==='date') {
            const date = type==='date' ? id : null;
            this.agenda.dispatchEvent(new CustomEvent('agenda:records', {detail:{
                kind: date ? null : id, start: date || this.period.start, end: date || this.period.end
            }}));
        }
        if(type==='session') window.dispatchEvent(new CustomEvent('history:session',{detail:this.completedId}));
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
        if(animate && !this.reducedMotion.matches) {
            this.track.scrollTo({left,behavior:'smooth'});
            return; // Scroll events move the indicator with the slide.
        }
        this.track.scrollLeft=left;
        this.markPage(this.index);
    }

    markPage(position){
        this.index=Math.round(position);
        const page=this.reducedMotion.matches ? this.index : position;
        const fraction=page-Math.floor(page);
        this.pages.style.setProperty('--page',String(page));
        // The ends meet the two adjacent dots halfway through a swipe.
        this.pages.style.setProperty('--stretch',String(1+4*fraction*(1-fraction)));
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
        const todayGym = entries.find(e => e.kind === 'gym' && e.cycleId === engine.cycleId &&
            !e.archivedByRestart && !engine.isDaySealed(e.day));
        const current = todayGym ? entries.find(e => e.extraRun) :
            entries.find(e=>e.status==='started') || entries.find(e=>e.kind!=='rest' && e.status==='planned')
            || entries.find(e=>e.kind!=='rest') || entries[0];
        const active = engine.state.activeDay;
        const carried = todayGym?.day !== active && !engine.isDaySealed(active) && view.entries.some(entry =>
            entry.cycleId === engine.cycleId && entry.day === active && entry.status === 'started' && !entry.archivedByRestart);
        const recent=view.averages[this.shortWindow?0:1];
        this.period=recent;
        this.completedId=current?.kind==='gym' && current.status==='completed' ? current.id : null;
        const stats=engine.trainingStatsSnapshot();
        const fresh = !stats.workouts.length && !stats.logs.length && !view.entries.some(e=>e.status==='completed');
        const sets=muscleSummary(stats,engine.exerciseLibrary,today,28);
        const muscles=[...new Set(['chest',...sets.map(r=>r.muscle),
            ...Object.values(engine.exerciseLibrary).map(e=>e.sequencing?.primary).filter(Boolean)])];
        const slides=muscles.map(m=>{
            const row=sets.find(r=>r.muscle===m);
            const name=m.replaceAll('_',' ').replace(/^./,c=>c.toUpperCase());
            const detail=row?.current ? `${row.current-row.estimated} logged · ${row.estimated} estimated\n${row.frequency.toFixed(1)}× / week · 28 days` : 'No sets in 28 days';
            const unit = row?.current === 1 ? 'set' : 'sets';
            return tile('volume:'+m,label(name,detail)+`<strong>${row?.estimated?'≈':''}${row?.current || '–'}${row?.current ? `<span class="ov-unit"> ${unit}</span>`:''}</strong>`);
        });
        const nextRun=view.entries.filter(e=>e.kind==='run'&&e.date>=today&&e.status==='planned').sort((a,b)=>a.date.localeCompare(b.date))[0];
        const metric=(kind,title)=>tile('records:'+kind,`<span class="ov-count"><strong>${recent[kind].count}</strong>${icon(kind)}</span>`+label(title,recent[kind].perWeek.toFixed(1)+' per week'),'ov-metric');
        const dots=Array.from({length:28},(_,i)=>{
            const date=addDays(today,i-27);
            const entries=view.entries.filter(e=>e.date===date&&e.status==='completed'&&(e.kind==='gym'||e.kind==='run'||e.extraRun));
            const gym=entries.some(e=>e.kind==='gym'),run=entries.some(e=>e.kind==='run'||e.extraRun);
            const desc=dateLabel(date)+' · '+(entries.map(e=>e.title||e.kind).join(', ')||'No recorded session');
            return `<button data-action="date:${date}" ${date===today?'aria-current="date"':''} aria-label="${escape(desc).replaceAll('"','&quot;')}"><i aria-hidden="true" class="ov-dot ${gym?'gym':''} ${run?'run':''}"></i></button>`;
        });
        const hint = (todayGym || current?.kind === 'run' && current.status === 'planned')
            ? recoveryHint(engine.garminRecovery) : '';
        const cards=[
            (carried ? workoutTile(engine,active) : '') + (todayGym ? workoutTile(engine,todayGym.day) : '')
                + (todayGym && !current ? '' : tile(this.completedId?'session':current?.status==='completed'?'date:'+today:'agenda',label(current?.recovery?'Recovery':current?.kind==='rest'?'Rest':current?.title||'Available',
                    current?.status==='completed'?'Completed today':current?.streakBreak?'Three-day training limit':current?.recovery?'Day after running':'Today')+
                    (current?.kind==='run' || current?.extraRun ? icon('run'):'')+icon('next'),'ov-next'))
                + (hint ? '<p class="ov-recovery">' + escape(hint) + '</p>' : ''),
            `<section><button class="ov-period" data-action="period" aria-label="Change frequency period, last ${this.shortWindow?14:28} days">Last ${this.shortWindow?14:28} days ${icon('swap')}</button><div class="ov-pair ${this.stack?'stacked':''}">${metric('gym','Gym sessions')}${metric('run','Runs')}</div></section>`,
            `<section class="ov-tile"><b>Training days</b>
                <small class="ov-legend">Last 28 days
                    <span><i aria-hidden="true" class="ov-dot gym"></i>Gym</span>
                    <span><i aria-hidden="true" class="ov-dot run"></i>Run</span>
                    <span><i aria-hidden="true" class="ov-dot gym run"></i>Both</span>
                </small>
                <div class="ov-dots">${dots.slice(0,7).map((_,i)=>`<small aria-hidden="true">${new Date(addDays(today,i-27)+'T12:00:00').toLocaleDateString(undefined,{weekday:'narrow'})}</small>`).join('')}${dots.join('')}</div><small class="ov-date">Today · ${dateLabel(today)}</small></section>`,
            `<section class="ov-tile ov-volume"><button data-action="step:-1" aria-label="Previous muscle">${icon('next','back')}</button><div class="ov-track">${slides.join('')}</div><button data-action="step:1" aria-label="Next muscle">${icon('next')}</button><span class="ov-pages" aria-hidden="true">${'<i></i>'.repeat(slides.length)}</span></section>`,
            tile(nextRun?'agenda:'+nextRun.date:'agenda',label('Norwegian 4×4',runContext(view,nextRun))+icon('run')+icon('next'),'ov-run')
        ];
        if (fresh) {
            const next = view.entries.find(e => e.date>today && e.status==='planned' && ['gym','run'].includes(e.kind));
            cards[1]=cards[2]=cards[3]='';
            const slot = this.order.find(i=>[1,2,3].includes(i) && !this.hidden.has(i));
            if (slot !== undefined) {
                cards[slot] = (next && !(next===nextRun && !this.hidden.has(4)) ?
                    tile('agenda:'+next.date,label(next.title,'Next · '+dateLabel(next.date))+icon('next'),'ov-next') : '') +
                    '<div class="ov-start"><button data-action="backfill">Record a past activity</button><button data-action="restore">Restore backup</button></div>';
            }
            if (!nextRun) cards[4]='';
        }
        root.innerHTML=this.order.filter(i=>!this.hidden.has(i)).map(i=>cards[i]).join('')+'<button data-action="edit">Customize Home</button>';
        this.track=root.querySelector('.ov-track');
        if(this.track){
            this.pages=root.querySelector('.ov-pages');
            this.reducedMotion=window.matchMedia('(prefers-reduced-motion: reduce)');
            this.index%=muscles.length;
            const track=this.track;
            track.onscroll=()=>{
                const width=track.clientWidth;
                if(track!==this.track || !width)return;
                this.markPage(Math.max(0,Math.min(slides.length-1,track.scrollLeft/width)));
            };
            this.restore();
        }
    }
}
