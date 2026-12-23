import { typeOfSet } from './SetRecord.js';

// FIT profile category and exercise number. Keep the dashboard title for machine variants.
const exercises = {
    LOW_INC_DB_PRESS:[0,9], INC_MACH_PR:[0,8], REVERSE_HACK_SQUAT:[28,62],
    PENDULUM_SQUAT:[28,61], HACK_SQUAT:[28,9], LEG_PRESS:[28,0],
    CABLE_FLY:[9,0], MACH_LATERAL:[14,24], CABLE_LATERAL:[14,14], DB_LATERAL:[14,34],
    LEG_EXTENSION:[6,34], CABLE_OH_EXT:[30,5], RDL_BARBELL:[8,23], DB_RDL:[8,4],
    SMITH_RDL:[8,23], NEUTRAL_PULLUP:[21,24], LAT_PULLDOWN:[21,13], SEATED_L_CURL:[15,1],
    CS_ROW:[23,40], WIDE_CABLE_ROW:[23,33], REV_PEC_DECK:[14,25], FACE_PULL:[23,5],
    INC_DB_CURL:[7,22], PREACHER_CURL:[7,19], HIGH_INC_SMITH:[0,10],
    SEATED_DB_OHP:[24,17], TRI_PUSHDOWN:[30,39], STANDING_CALF_RAISE:[1,19]
};

export function fitPlan(engine) {
    const day = engine.state.day;
    const workout = engine.protocolData[day];
    const slots = engine.getExerciseOrder(day).filter(slot => !engine.isSkipped(day, slot));
    const lifts = slots.map(slot => {
        const ex = workout.exercises[slot], id = ex._exerciseId;
        // Include saved sets from the selected session. A partial log only replaces matching positions.
        const logs = engine.logs.filter(l => l.exercise_id === id && l.sets.length)
            .sort((a,b) => Date.parse(b.sets.at(-1).timestamp) - Date.parse(a.sets.at(-1).timestamp));
        const [low, high] = ex.reps.split('-').map(Number);
        const sets = Array.from({length: ex.sets + 1}, (_, n) => {
            const phase = n ? 'work' : 'warmup';
            const saved = logs.map(log => log.sets.filter(s => typeOfSet(s) === phase)[n ? n-1 : 0]).find(Boolean);
            return {
                label: n ? n + '/' + ex.sets : 'WU',
                kg: saved?.weight_kg ?? null,
                reps: saved?.reps ?? (n ? Math.floor((low + high)/2) : 12),
                saved: !!saved
            };
        });
        return {id, name:ex.name, range:ex.reps, rir:ex.rir, rest:engine.rawWorkouts[day].exercises[slot].rest_sec, sets};
    });
    return {title:workout.title, lifts};
}

// Narrow FIT writer for the four workout messages. The SDK decodes exports in tests only.
function crc(bytes) {
    let c = 0;
    for (const byte of bytes) {
        c ^= byte;
        for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ ((c & 1) ? 0xa001 : 0);
    }
    return c;
}

export function encodeFit({title, lifts}) {
    const steps = [], titles = [], data = [];
    const u16 = n => [n & 255, (n >>> 8) & 255];
    const u32 = n => [...u16(n), ...u16(n >>> 16)];
    const string = s => [...new TextEncoder().encode(s), 0];
    // Redefine local message zero for variable length strings and optional weights.
    function write(number, fields) {
        data.push(0x40, 0, 0, ...u16(number), fields.length);
        for (const [id,type,value] of fields) {
            if (value.length > 255) throw Error('Workout text too long for Garmin.');
            data.push(id,value.length,type);
        }
        data.push(0);
        for (const [, ,value] of fields) data.push(...value);
    }
    for (const lift of lifts) {
        const [category, variant] = exercises[lift.id];
        titles.push([[254,132,u16(titles.length)], [0,132,u16(category)], [1,132,u16(variant)], [2,7,string(lift.name)]]);
        lift.sets.forEach(({kg,reps,label}, i) => {
            if (!Number.isInteger(reps) || reps < 1 || reps > 1000 ||
                (kg !== null && (!Number.isFinite(kg) || kg < 0 || kg > 655.34))) {
                throw Error('Check the weight and reps for ' + lift.name + '.');
            }
            const name = lift.name + ' ' + label;
            const load = kg === null ? '' : kg + ' kg x ';
            const cue = name + ' | ' + load + reps;
            const notes = cue + (i ? ' | ' + lift.range + ' reps, ' + lift.rir + ' RIR' : '');
            const fields = [[10,132,u16(category)], [11,132,u16(variant)], [13,132,u16(1)]];
            if (kg !== null) fields.push([12,132,u16(Math.round(kg * 100))]);
            steps.push({name, cue, notes, fields, intensity:i ? 0 : 2, duration:29, value:reps});
            steps.push({intensity:1, duration:i ? 0 : 5, value:i ? lift.rest * 1000 : 0});
        });
    }
    if (!steps.length || steps.length > 50) throw Error('Select a workout with 1 to 25 sets.');
    const serial = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    write(0, [[0,0,[5]], [1,132,u16(255)], [2,132,u16(1)], [3,140,u32(serial)],
        [4,134,u32(Math.floor(Date.now()/1000)-631065600)]]);
    write(26, [[4,0,[10]], [11,0,[20]], [6,132,u16(steps.length)], [8,7,string(title+' KG')]]);
    steps.forEach((s,i) => {
        const next = steps[i+1];
        const name = s.name ?? (next ? 'Next '+next.name : 'Finish');
        const notes = s.notes ?? (next ? 'Next '+next.cue : 'All sets done');
        write(27, [[254,132,u16(i)], [0,7,string(name)], [1,0,[s.duration]], [2,134,u32(s.value)],
            [3,0,[2]], [4,134,u32(0)], [7,0,[s.intensity]], [8,7,string(notes)], ...(s.fields || [])]);
    });
    for (const fields of titles) write(264,fields);
    const header = [14,32,...u16(21223),...u32(data.length),...string('.FIT').slice(0,4)];
    return Uint8Array.from([...header,...u16(crc(header)),...data,...u16(crc(data))]);
}
