// Knowledge views keep their own navigation and cache. No changes to saved profiles until import.
(() => {
    'use strict';
    const codes = WORLD_ATHLETICS_CODE_BY_INDEX;
    const names = ['100m','Weitsprung','Kugel','Hochsprung','400m','110mH','Diskus','Stabhoch','Speer','1500m'];
    const disciplines = {
        DEC:'Zehnkampf', DECJ:'Zehnkampf U20', DECY:'Zehnkampf U18', HEP:'Siebenkampf', PEN:'Fünfkampf',
        LJ:'Weitsprung', TJ:'Dreisprung', PV:'Stabhochsprung', HJ:'Hochsprung', SP:'Kugelstoßen',
        DT:'Diskuswurf', JT:'Speerwurf', HT:'Hammerwurf', '110H':'110mH'
    };
    function disciplineName(r) {
        const code = r.disciplineCode;
        if (Object.hasOwn(disciplines,code)) return disciplines[code];
        if (/^\d+$/.test(code)) return code+'m';
        // Translate the base name but retain youth heights, weights and age groups.
        return (r.discipline || code || 'Leistung')
            .replace(/(\d+)\s*(?:Metres|m)\s+Hurdles/gi,'$1mH')
            .replace(/(\d+)\s*Metres/gi,'$1m')
            .replace(/High Jump/gi,'Hochsprung').replace(/Long Jump/gi,'Weitsprung')
            .replace(/Triple Jump/gi,'Dreisprung').replace(/Pole Vault/gi,'Stabhochsprung')
            .replace(/Shot Put/gi,'Kugelstoßen').replace(/Discus Throw/gi,'Diskuswurf')
            .replace(/Javelin Throw/gi,'Speerwurf').replace(/Hammer Throw/gi,'Hammerwurf')
            .replace(/Decathlon/gi,'Zehnkampf').replace(/Heptathlon/gi,'Siebenkampf')
            .replace(/Pentathlon/gi,'Fünfkampf').replace(/Relay/gi,'Staffel')
            .replace(/Steeplechase/gi,'Hindernis').replace(/Race Walk/gi,'Gehen')
            .replace(/Half Marathon/gi,'Halbmarathon').replace(/Cross Country/gi,'Crosslauf')
            .replace(/Boys/gi,'U18');
    }
    const year = () => new Date().getFullYear();
    const day = 86400000;
    const date = value => value ? new Date(value).toLocaleDateString('de-DE', { timeZone: 'UTC' }) : '–';
    const fullName = a => [a.firstname, a.lastname].filter(Boolean).join(' ');
    const city = r => r.location?.city || r.location?.stadium || '';
    const info = (...parts) => parts.filter(Boolean).join(' · ');
    const keyOf = r => [r.athlete.id, r.competitionId, r.date.slice(0,10)].join(':');
    const sameResult=(a,b)=>a.athlete.id===b.athlete.id && +a.mark===+b.mark && a.date.slice(0,10)===b.date.slice(0,10);
    const points = (mark, i) => {
        const type = getDisciplineType(i+1);
        return calculateDecathlonPoints(type, parsePerformanceValue(mark, type), ...getABCValues(i+1));
    };
    const people = new Map(knowledgeSeed.athletes.map(a => [a.id, a]));
    const bests=new Map((knowledgeSeed.bests || []).map(([id,firstname,lastname,country,mark,date,city])=>{
        const athlete={id,firstname,lastname,country};
        people.set(id,athlete);
        return [id,{athlete,mark:String(mark),date,location:{city},disciplineCode:'DEC',legal:true}];
    }));
    const marks=(knowledgeSeed.marks || []).map(([aid,competitionId,date,mark,city])=>({
        athlete:people.get(aid),competitionId,date,mark:String(mark),location:{city},disciplineCode:'DEC',legal:true
    }));
    const meets = knowledgeSeed.medals.map(([category,id,place,mark,aid,firstname,lastname,country,date,city]) => {
        const athlete = {id:+aid, firstname, lastname, country};
        if(!people.has(+aid)) people.set(+aid, athlete);
        const historical=date<'1985';
        return {category, competitionId:+id, place:+place, mark, athlete, date, location:{city}, historical,
            competition:{OS:'Olympische Spiele',WM:'Weltmeisterschaften',EM:'Europameisterschaften'}[category],
            disciplineCode:historical?'HIST':'DEC',discipline:'Zehnkampf'};
    });
    const seed = knowledgeSeed.scores.map(([aid,id,date,mark,city,competition,place,values,legal]) => ({
        athlete:people.get(aid), competitionId:id, date, mark:String(mark), location:{city}, competition, place,
        componentValues:values, componentPoints:values.map(points), disciplineCode:'DEC', legal
    }));
    const records = knowledgeSeed.records.map(([group,disciplineCode,mark,date,city,country,id,firstname,lastname]) =>
        ({group:+group, disciplineCode, mark, date, location:{city}, athlete:{id:+id, firstname, lastname, country}}));
    const groups = {1:'Weltrekord',12:'Europarekord',9:'Olympiarekord',6:'WM-Rekord',4:'Weltjahresbestleistung'};
    const cache = new Map();
    const pending = new Map();
    let db;
    const ready = new Promise(resolve => {
        try {
            const req = indexedDB.open('zehnkampf-wissen', 1);
            req.onupgradeneeded = () => req.result.createObjectStore('wissen', {keyPath:'key'});
            req.onsuccess = () => {
                db = req.result;
                const read = db.transaction('wissen').objectStore('wissen').getAll();
                read.onsuccess = () => {
                    for (const item of read.result) if (!cache.has(item.key)) cache.set(item.key, item);
                    resolve();
                };
                read.onerror = () => resolve();
            };
            req.onblocked = req.onerror = () => resolve();
        } catch { resolve(); }
    });
    async function save(key, data) {
        const entry = {key, data, time:Date.now()};
        cache.set(key, entry);
        await ready;
        if(!db || cache.get(key)!==entry) return;
        try {
            const tx=db.transaction('wissen','readwrite');
            tx.objectStore('wissen').put(entry);
            await new Promise(resolve=>{tx.oncomplete=tx.onabort=resolve;});
        } catch { /* Memory-only fallback when storage is disabled. */ }
    }
    function request(key, load) {
        if (!pending.has(key)) {
            pending.set(key, load().then(async data => {
                const persisted=save(key, data);
                if(!String(key).startsWith('rank:')) await persisted;
                return data;
            }).finally(() => pending.delete(key)));
        }
        return pending.get(key);
    }
    function athleteData(athlete, results) {
        const decathlons = collectDecathlons(results).map(r => ({...r, athlete}));
        for(const r of seed) {
            if(r.athlete.id===athlete.id && !r.competitionId && !decathlons.some(e=>sameResult(e,r))) decathlons.push(r);
        }
        const link = createWorldAthleticsIdentity(athlete);
        if (!link) throw Error('Athlet nicht gefunden');
        const pb = athlete.personalbests || athlete.personalBests || [];
        const sb = athlete.seasonsbests || athlete.seasonBests || athlete.seasonsBests || [];
        link.personalBests = buildWorldAthleticsBestMap(pb, true);
        link.seasonBests = mergeWorldAthleticsBestMaps(buildWorldAthleticsBestMap(sb,false,year()),
            buildWorldAthleticsBestMap(results,false,year()));
        return {athlete,results,decathlons,link,pb,sb};
    }
    function loadAthlete(id) {
        return request(id, async () => {
            const [a, results] = await Promise.all([fetchWorldAthleticsJson('/athletes/'+id),
                fetchWorldAthleticsJson('/athletes/'+id+'/results')]);
            if (Number(a.id)!==id || !Array.isArray(results)) throw Error('Unvollständige Daten');
            const {firstname,lastname,country,birthdate,birthdateOnlyYear} = a;
            const athlete = {id,firstname,lastname,country,birthdate,birthdateOnlyYear,worldRank:decathlonRank(a),
                personalbests:a.personalbests || a.personalBests, seasonsbests:a.seasonsbests || a.seasonBests || a.seasonsBests};
            const data = athleteData(athlete, results);
            return {athlete, results, decathlons:data.decathlons};
        });
    }
    function athleteSnapshot(a) {
        const entry = cache.get(a.id);
        if (entry) {
            const data = athleteData(entry.data.athlete, entry.data.results);
            data.link.dataFormatVersion = WORLD_ATHLETICS_DATA_FORMAT_VERSION;
            data.link.lastSyncedAt = entry.time;
            return data;
        }
        const events = pool().filter(r=>r.athlete.id===a.id);
        const link = getLinkedWorldAthleticsProfiles().find(p=>p.worldAthletics.athleteId===a.id)?.worldAthletics;
        const results=new Map();
        for(const r of [...marks,...championships(),...events]) {
            if(r.athlete.id===a.id) results.set(r.date.slice(0,10),r);
        }
        if (!results.size && !link) return null;
        const identity=link || createWorldAthleticsIdentity(a);
        const pb=bests.get(a.id);
        if(pb && !link) identity.personalBests.DEC={value:pb.mark,year:+pb.date.slice(0,4)};
        return {athlete:a,link:identity,results:[...results.values()],decathlons:events,pb:[],sb:[]};
    }
    function loadRecords() {
        return request('records', async () => {
            const list = await fetchWorldAthleticsJson('/records');
            const categories = [...Object.keys(groups).map(Number),20];
            const rows = [];
            for (const group of categories) {
                if (!list.some(item=>item.id===group)) continue;
                const data = await fetchWorldAthleticsJson('/records/'+group);
                for (const r of data) {
                    const athlete = r.athletes?.[0];
                    if (r.sex==='M' && athlete?.id && !r.location?.indoor &&
                        (group===20 ? codes.includes(r.disciplineCode) : r.disciplineCode==='DEC')) {
                        rows.push({...r,group,athlete});
                    }
                }
            }
            if (!rows.some(r=>r.group===1)) throw Error('Keine Rekorddaten');
            for(const group of categories) {
                if(group===4 || rows.some(r=>r.group===group)) continue;
                rows.push(...(cache.get('records')?.data || records).filter(r=>r.group===group));
            }
            return rows;
        });
    }
    const series = {
        OS: ['The Olympic Games', /^(?:The )?[IVXL]+ Olympic Games$/i],
        WM: ['World Athletics Championships', /^World Athletics Championships(?: .+)?$/i],
        EM: ['European Athletics Championships', /^European Athletics Championships(?: .+)?$/i]
    };
    const seriesKey=group=>'championships:'+group;
    function championships() {
        const editions=Object.keys(series).flatMap(group=>cache.get(seriesKey(group))?.data || []);
        const replaced=new Set(editions.map(e=>e.id));
        return meets.filter(r=>!replaced.has(r.competitionId)).concat(editions.flatMap(e=>e.rows));
    }
    function addComponents(rows,days) {
        const marks=new Map(rows.map(r=>[r.athlete.id,Array(10).fill('')]));
        for(const day of days) for(const event of day.events) {
            const index=codes.indexOf(event.disciplineCode);
            if(event.sex!=='M' || index<0) continue;
            for(const race of event.races) {
                if(!/^Combined\b/i.test(race.race)) continue;
                for(const result of race.results) {
                    const values=marks.get(result.athletes?.[0]?.id);
                    const mark=parseWorldAthleticsMark(event.disciplineCode,result.mark);
                    if(values && mark) values[index]=formatWorldAthleticsMark(event.disciplineCode,mark);
                }
            }
        }
        for(const row of rows) {
            const values=marks.get(row.athlete.id);
            if(!row.place || !values.every(Boolean)) continue;
            const scores=values.map(points);
            if(scores.every(p=>p>0) && scores.reduce((sum,p)=>sum+p,0)===+row.mark) {
                row.componentValues=values;
                row.componentPoints=scores;
            }
        }
    }
    async function readFinal(group,meet) {
        const path='/competitions/'+meet.id+'/results?';
        const data=await fetchWorldAthleticsJson(path+'eventId=10229629');
        const event=data.events.find(e=>e.sex==='M' && e.disciplineCode==='DEC');
        const final=event?.races.find(r=>r.race==='Final');
        if(!final?.results?.length) throw Error('Kein Finale');
        const rows=final.results.map(r=>{
            const a=r.athletes?.[0];
            if(!a?.id || !a.lastname || !r.date || !Number.isInteger(r.place) || (r.place>0 && !(+r.mark>0))) {
                throw Error('Unvollständiges Finale');
            }
            return {category:group,competitionId:meet.id,competition:meet.name,disciplineCode:'DEC',
                date:r.date.slice(0,10),location:r.location || meet.location,mark:String(r.mark || ''),place:r.place,
                athlete:{id:a.id,firstname:a.firstname,lastname:a.lastname,country:r.country || a.country}};
        });
        if(![1,2,3].every(p=>rows.some(r=>r.place===p)) || new Set(rows.map(r=>r.athlete.id)).size!==rows.length) {
            throw Error('Unvollständiges Podium');
        }
        // A missing component feed must not take down the official final standings.
        if(final.day>1) {
            try {
                const days=await Promise.all([final.day-1,final.day].map(n=>fetchWorldAthleticsJson(path+'day='+n)));
                addComponents(rows,days);
            } catch { /* Retry component results on the next sync. */ }
        }
        return {id:meet.id,rows};
    }
    function loadSeries(group) {
        const key=seriesKey(group);
        return request(key,async()=>{
            const [query,pattern]=series[group];
            const calendar=await fetchWorldAthleticsJson('/competitions?name='+encodeURIComponent(query));
            const candidates=calendar.filter(m=>pattern.test(m.name) && m.hasResults &&
                !/indoor|relay|U\d{2}|junior|youth|masters|para\b/i.test(m.name) &&
                !m.location?.indoor && Number.isInteger(m.id) && Date.parse(m.start)<=Date.now());
            if(!candidates.length) throw Error('Kein Wettkampfkalender');
            const saved=new Map((cache.get(key)?.data || []).map(e=>[e.id,e]));
            const known=meets.filter(r=>r.category===group);
            const latest=known.reduce((d,r)=>r.date>d?r.date:d,'');
            for(const meet of candidates) {
                const previous=saved.get(meet.id)?.rows || known.filter(r=>r.competitionId===meet.id);
                if(previous.length && meet.start.slice(0,4)<latest.slice(0,4)) continue;
                if(previous.length && Date.parse(meet.start)<Date.now()-365*day && (!saved.has(meet.id) || previous.some(r=>r.componentValues))) continue;
                const edition=await readFinal(group,meet);
                if(edition.rows.length<previous.length) throw Error('Unvollständige Ergebnisliste');
                for(const row of edition.rows) {
                    const prior=previous.find(r=>r.athlete.id===row.athlete.id && r.mark===row.mark);
                    if(!row.componentValues && prior?.componentValues) {
                        row.componentValues=prior.componentValues;
                        row.componentPoints=prior.componentPoints;
                    }
                }
                saved.set(meet.id,edition);
            }
            return [...saved.values()];
        });
    }
    function complete(r) {
        return r.disciplineCode==='DEC' && +r.mark>0 && hasValidWorldAthleticsDecathlonComponents(r)
            && r.componentValues.every((v,i)=>points(v,i)>0);
    }
    function pool() {
        const rows = new Map();
        for (const r of seed) if (complete(r)) rows.set(keyOf(r),r);
        for (const {data} of cache.values()) {
            // Cached world ranks can be null when the athlete is not currently ranked.
            for (const r of data?.decathlons || []) if (complete(r)) rows.set(keyOf(r),r);
        }
        for(const group of Object.keys(series)) {
            for(const edition of cache.get(seriesKey(group))?.data || []) {
                for(const r of edition.rows) {
                    const prior=rows.get(keyOf(r));
                    if(prior && prior.mark!==r.mark) rows.delete(keyOf(r));
                    if(!rows.has(keyOf(r)) && complete(r)) rows.set(keyOf(r),r);
                }
            }
        }
        return [...rows.values()].sort((a,b)=>b.mark-a.mark || b.date.localeCompare(a.date));
    }

    function el(tag, text, cls) {
        const n = document.createElement(tag);
        if (text != null) n.textContent = text;
        if (cls) n.className = cls;
        return n;
    }
    const muted = text => el('div',text,'wk-muted');
    function button(label, fn, cls='wk-action') {
        const n=el('button',label,cls);
        n.type='button';
        n.onclick=fn;
        return n;
    }
    function line(title, sub, mark, fn) {
        const row=fn ? button('',fn,'wk-line') : el('div',null,'wk-line');
        const left=el('span',title);
        if (sub) left.append(el('small',sub));
        row.append(left);
        if (mark) row.append(el('strong',mark));
        return row;
    }
    function table(headers, rows) {
        const t=el('table');
        const head=t.createTHead().insertRow();
        for (const h of headers) head.append(el('th',h));
        const body=t.createTBody();
        for (const row of rows) {
            const tr=body.insertRow();
            for (const v of row) tr.insertCell().append(v ?? '–');
        }
        return t;
    }
    function select(label, options, value, change) {
        const n=el('select');
        n.setAttribute('aria-label',label);
        for(const [id,title] of options) n.add(new Option(title,id));
        n.value=String(value);
        n.onchange=()=>change(n.value);
        return n;
    }
    function switcher(labels, current, action) {
        const bar=el('div',null,'wk-switch');
        labels.forEach((s,i)=>{
            const b=button(s,()=>action(i),'');
            b.setAttribute('aria-pressed',String(i===current));
            bar.append(b);
        });
        return bar;
    }
    const stack=[];
    let state={tab:0};
    let root;
    let version=0;
    const active = () => currentViewKey==='document:wissen' && root?.isConnected;
    const scroll = () => getContentScrollArea().scrollTop;
    function remember() {
        state.y=scroll();
        stack.push(state);
    }
    function go(next) {
        remember();
        state=next;
        render();
    }
    function back() {
        if (!stack.length) return navigateToHome();
        state=stack.pop();
        render();
    }
    function change(options) {
        Object.assign(state,options,{y:0,limit:25});
        render();
    }
    let lastAttempt=0;
    let syncing=false;
    async function refreshChampionships() {
        await ready;
        if(!active() || state.tab===3 || syncing || !navigator.onLine || Date.now()-lastAttempt<60000) return;
        const due=Object.keys(series).filter(g=>Date.now()-(cache.get(seriesKey(g))?.time || 0)>=day);
        if(!due.length) return;
        lastAttempt=Date.now();
        const results=await Promise.allSettled(due.map(loadSeries));
        if(!active() || !results.some(r=>r.status==='fulfilled') || state.person || state.event) return;
        if(state.tab!==2 && !(state.tab===1 && state.page===2)) return;
        const update=()=>{
            if(!active()) return;
            state.y=scroll();
            render();
        };
        // Updating while typing would dismiss the phone keyboard.
        const field=root.querySelector('input:focus');
        if(field) field.addEventListener('blur',()=>setTimeout(()=>{if(field.isConnected && !field.matches(':focus')) update();},150),{once:true});
        else update();
    }
    function render() {
        if (!active()) return;
        const id=++version;
        destroyAnalysisCharts();
        root.replaceChildren();
        const tabs=['Athleten','Rekorde','Statistik','Regeln'];
        const tab=state.tab ?? 0;
        const nav=createAnalysisTabs(tabs.map((label,i)=>({label,key:String(i)})),String(tab),key=>{
            stack.length=0;
            state={tab:+key};
            render();
        },back);
        nav.querySelector('button').setAttribute('aria-label',stack.length?'Zurück':'Zurück zur Startseite');
        const body=el('section');
        root.append(nav,body);
        if (state.event) showEvent(body,state.event);
        else if (state.person) showPerson(body,id);
        else [search,showRecords,statistics,rules][tab](body,id);
        getContentScrollArea().scrollTop=state.y || 0;
        if(tab!==3) refreshChampionships();
    }
    window.showKnowledge = host => {
        stack.length=0;
        state={tab:0};
        root=el('article',null,'wissen');
        host.replaceChildren(root);
        render();
    };
    ready.then(()=>{
        if (active() && !root.querySelector('input:focus')) render();
    });
    function person(a, target=null) {
        const recent=cache.get('recent')?.data || [];
        const {id,firstname,lastname,country}=a;
        save('recent',[{id,firstname,lastname,country},...recent.filter(r=>r.id!==id)].slice(0,5));
        go({person:a,target,part:0});
    }
    function search(body) {
        const input=el('input');
        input.type='search';
        input.placeholder='Zehnkämpfer suchen';
        input.setAttribute('aria-label',input.placeholder);
        input.value=state.query || '';
        const found=el('div');
        body.append(input,found);
        const linked=new Map();
        for(const p of getLinkedWorldAthleticsProfiles()){
            const l=p.worldAthletics;
            linked.set(l.athleteId,{id:l.athleteId,firstname:l.athleteName,country:l.country});
        }
        const recent=cache.get('recent')?.data || [];
        const stored=[...cache.values()].map(item=>item.data?.athlete).filter(Boolean);
        for(const group of Object.keys(series)) {
            for(const e of cache.get(seriesKey(group))?.data || []) stored.push(...e.rows.map(r=>r.athlete));
        }
        const list=(items,title)=>{
            if (title && items.length) found.append(el('h3',title));
            for(const a of items) found.append(line(fullName(a),'',a.country,()=>person(a)));
        };
        let timer, revision=0;
        function update(fetch=true) {
            clearTimeout(timer);
            const n=++revision;
            const term=input.value.trim();
            state.query=input.value;
            found.replaceChildren();
            if (!term) {
                list(recent,'Zuletzt angesehen');
                list([...linked.values()],'Meine Athleten');
                list(knowledgeSeed.athletes.slice(0,6),'Zum Entdecken');
                return;
            }
            if (term.length<2) return found.append(muted('Mindestens zwei Zeichen eingeben.'));
            const local=[...new Map([...recent,...linked.values(),...people.values(),...stored].map(a=>[a.id,a])).values()]
                .filter(a=>normalizeWorldAthleticsSearchText(fullName(a)).includes(normalizeWorldAthleticsSearchText(term)));
            const draw=(items,status)=>{
                if (!found.isConnected || !active() || revision!==n) return;
                found.replaceChildren();
                const merged=[...new Map([...items,...local].map(a=>[a.id,a])).values()].slice(0,5);
                list(merged);
                if(status || !merged.length) found.append(muted(status || 'Keine Zehnkämpfer gefunden.'));
                state.matches=items;
            };
            if(!fetch && state.matches?.length) return draw(state.matches);
            draw([],'Suche bei World Athletics …');
            timer=setTimeout(async()=>{
                if(!found.isConnected || !active()) return;
                try { draw(await searchWorldAthleticsDecathletes(term,5,partial=>draw(partial,'Suche läuft …'))); }
                catch { draw([],'Offline · Nur gespeicherte Athleten verfügbar.'); }
            },WORLD_ATHLETICS_SEARCH_DEBOUNCE_MS);
        }
        input.oninput=()=>update();
        input.onkeydown=e=>{if(e.key==='ArrowDown') found.querySelector('button')?.focus();};
        update(false);
    }

    function refresh(body,id,key,load) {
        const saved=cache.get(key);
        if(saved && Date.now()-saved.time<day) {
            body.append(muted('Stand: '+date(saved.time)));
            return;
        }
        const status=muted('World Athletics wird aktualisiert …');
        body.append(status);
        load().then(()=>{
            if (!active() || version!==id) return;
            state.y=scroll();
            render();
        }).catch(()=>{
            if (!active() || version!==id) return;
            status.textContent=saved ? 'Offline · Stand: '+date(saved.time) : 'Abruf nicht möglich. Nur lokale Daten verfügbar.';
            status.append(button('Erneut versuchen',render));
        });
    }
    function showPerson(body,id) {
        const a=state.person;
        const data=athleteSnapshot(a);
        const athlete=data?.athlete || a;
        const heading=el('h2',fullName(athlete));
        heading.append(el('span','  '+athlete.country,'wk-nation'));
        body.append(heading);
        if (athlete.birthdate) {
            const dob=new Date(athlete.birthdate);
            const age=year()-dob.getUTCFullYear()-Number(new Date().toISOString().slice(5,10)<athlete.birthdate.slice(5,10));
            body.append(muted(athlete.birthdateOnlyYear ? 'Jahrgang '+dob.getUTCFullYear() : info(date(dob), age+' Jahre')));
        }
        refresh(body,id,a.id,()=>loadAthlete(a.id));
        if(!data) return;
        if(!cache.has(a.id)) body.append(muted('Offline-Auswahl · Kein vollständiger Verlauf'));
        if(state.target) {
            const r = data.decathlons.find(r=>r.disciplineCode==='DEC' && r.mark===String(state.target.mark)
                && Math.abs(Date.parse(r.date)-Date.parse(state.target.date))<3*day);
            if(r) {
                state={event:r};
                render();
                return;
            }
            if(cache.has(a.id)) body.append(muted('Zu dieser Leistung fehlen die Einzelresultate.'));
        }
        const stats=el('div',null,'wk-stats');
        for(const [title,map] of [['Persönliche Bestleistung',data.link.personalBests],['Saison '+year(),data.link.seasonBests]]) {
            const col=el('div');
            const total=map.DEC?.value;
            const r=total && data.decathlons.find(r=>r.mark===total && r.disciplineCode==='DEC'
                && (map===data.link.personalBests || +r.date.slice(0,4)===year()));
            col.append(el('small',title),el('b',total?total+' P':'–'));
            if(r) col.append(el('small',info(city(r),r.date.slice(0,4))));
            stats.append(col);
        }
        body.append(stats,switcher(['Leistungen','Wettkämpfe','Entwicklung'],state.part,part=>{
            state={person:a,part};
            render();
        }));
        const best=data.decathlons.filter(complete).sort((a,b)=>b.mark-a.mark || b.date.localeCompare(a.date))[0];
        if(state.part===0) {
            const values=(i)=>[data.link.personalBests[codes[i]]?.value,best?.componentValues[i],data.link.seasonBests[codes[i]]?.value];
            const rows=names.map((name,i)=>[name,...values(i).map((mark,col)=>{
                if(!mark) return '–';
                if(col===1) return button(mark,()=>go({event:best}),'');
                const match=[...(col===0?data.pb:data.sb),...data.results].find(r=>r.disciplineCode===codes[i] &&
                    r.legal && (col===0 || +r.date.slice(0,4)===year()) && parseWorldAthleticsMark(codes[i],r.mark)===parseWorldAthleticsMark(codes[i],mark));
                return match ? button(mark,()=>performance(match,data),'') : mark;
            })]);
            const results=table(['Disziplin','PB','10PB','SB'],rows);
            const summary=results.createTFoot().insertRow();
            const cell=summary.insertCell();
            cell.colSpan=4;
            if (best) {
                const open=line('Zehnkampf',info(city(best),date(best.date)),best.mark+' P',()=>go({event:best}));
                cell.append(open);
            } else cell.append(line('Zehnkampf','','–'));
            body.append(results);
        } else if(state.part===1) historyList(body,data);
        else development(body,data);
    }
    function performance(r,data) {
        const {modal,content}=createUnifiedModal(disciplineName(r),'min(94vw,440px)');
        const i=codes.indexOf(r.disciplineCode);
        const chosen=i>=0 && parseWorldAthleticsMark(codes[i],r.mark);
        const details=[
            ['Leistung',r.mark],['Punkte',chosen ? points(formatWorldAthleticsMark(codes[i],chosen),i)+' P' : null],
            ['Datum',date(r.date)],['Ort',getWorldAthleticsLocationLabel(r.location)],
            ['Wettkampf',r.competition],['Runde',r.race],['Platz',r.place],
            ['Wind',r.wind!=null && ['100','110H','LJ','200','TJ'].includes(r.disciplineCode)? r.wind+' m/s':null]
        ];
        for(const [label,v] of details) if(v) {
            const row=el('div');
            row.append(el('strong',label+': '),String(v));
            content.append(row);
        }
        const event=data.decathlons.find(e=>e.competitionId && e.competitionId===r.competitionId && Math.abs(Date.parse(e.date)-Date.parse(r.date))<3*day);
        const more=createPrimaryButton(event?'Zehnkampf anzeigen':'Wettkampf anzeigen');
        more.onclick=()=>{
            closeModal(modal);
            if(event) go({event});
            else go({person:data.athlete,part:1,meet:r.competitionId});
        };
        if(r.competitionId && r.competitionId!==state.meet) content.append(more);
        document.body.append(modal);
    }
    function yearSelect(rows,label) {
        const years=[...new Set(rows.map(r=>r.date?.slice(0,4)).filter(Boolean))].sort().reverse();
        if (!years.includes(state.year)) state.year='';
        return select(label,[['','Alle Jahre'],...years.map(y=>[y,y])],state.year,year=>change({year}));
    }
    function historyList(body,data) {
        const rows=data.results.filter(r=>!state.meet || r.competitionId===state.meet);
        const byCode=new Map(rows.map(r=>[r.disciplineCode,disciplineName(r)]));
        if (!byCode.has(state.code)) state.code='';
        const filters=el('div',null,'wk-tools');
        filters.append(select('Disziplin',[['','Alle Disziplinen'],...[...byCode].sort((a,b)=>a[1].localeCompare(b[1]))],state.code || '',
            code=>change({code,finish:''})));
        if (!state.meet) filters.append(yearSelect(rows,'Jahr'));
        body.append(filters);
        const showDec=state.code?.startsWith('DEC');
        if (showDec) body.append(select('Vollständigkeit',[['','Alle Ergebnisse'],['complete','Vollständig'],['partial','Unvollständig']],
            state.finish || '',finish=>change({finish})));
        if (state.meet || state.year || state.code) {
            body.append(button(state.meet?'Alle Wettkämpfe anzeigen':'Filter zurücksetzen',
                ()=>change({meet:null,year:'',code:'',finish:''})));
        }
        const filtered=rows.filter(r=>{
            if (state.code && r.disciplineCode!==state.code || state.year && !r.date?.startsWith(state.year)) return false;
            if (!showDec || !state.finish) return true;
            const event=data.decathlons.find(e=>e.disciplineCode===r.disciplineCode && sameResult(e,{...r,athlete:data.athlete}));
            return Boolean(event && hasValidWorldAthleticsDecathlonComponents(event))===(state.finish==='complete');
        });
        if (!filtered.length) body.append(muted('Keine Leistungen für diese Auswahl.'));
        filtered.sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
        let prev='';
        paginate(body,filtered,r=>{
            const group=info(date(r.date),r.competition,city(r));
            if(group!==prev) body.append(el('h3',group));
            prev=group;
            const event=data.decathlons.find(e=>e.disciplineCode===r.disciplineCode && sameResult(e,{...r,athlete:data.athlete}));
            return line(disciplineName(r),info(r.race,r.place?'Platz '+r.place:null,r.location?.indoor?'Halle':null),
                r.mark || '–',()=>event?go({event}):performance(r,data));
        });
    }
    function paginate(body,rows,make) {
        const limit=state.limit || 25;
        rows.slice(0,limit).forEach((r,i)=>body.append(make(r,i)));
        if(rows.length>limit) body.append(button('Weitere anzeigen',()=>{
            state.limit=limit+25;
            state.y=scroll();
            render();
        }));
    }
    function chart(body,title,labels,datasets,options={},type='line',performances=null) {
        const card=createAnalysisChartCard(title,'',type==='bar');
        body.append(card);
        const config=getAnalysisChartDefaults();
        config.plugins.legend.display=datasets.length>1;
        if (performances) {
            config.plugins.tooltip.callbacks={
                label:ctx=>performances[ctx.dataIndex].mark + (performances[ctx.dataIndex].disciplineCode==='DEC'?' P':''),
                afterLabel:ctx=>{
                    const r=performances[ctx.dataIndex];
                    return [city(r),r.competition].filter(Boolean);
                }
            };
        }
        config.scales={x:{...getAnalysisScaleDefaults(),ticks:{color:'#bec8ce',maxTicksLimit:6}},y:{...getAnalysisScaleDefaults(),...options}};
        datasets.forEach((s,i)=>{
            s.borderColor=ANALYSIS_COLORS[i];
            s.backgroundColor=ANALYSIS_COLORS[i];
            s.borderWidth=2;
            s.pointRadius=3;
            s.tension=0;
        });
        createAnalysisChart(card,{type,data:{labels,datasets},options:config},title);
    }
    function development(body,data) {
        const code=state.discipline || 'DEC';
        body.append(select('Entwicklung',[['DEC','Zehnkampf'],...codes.map((c,i)=>[c,names[i]])],code,discipline=>change({discipline})));
        const time=WORLD_ATHLETICS_DISCIPLINES[code]?.isTime;
        const rows=(code==='DEC'?data.decathlons.filter(complete):data.results)
            .filter(r=>r.disciplineCode===code && parseWorldAthleticsMark(code,r.mark) && (code==='DEC' || r.legal))
            .sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
        if(rows.length) chart(body,code==='DEC'?'Punkteverlauf':names[codes.indexOf(code)]+(time?' · Sekunden':' · Meter'),
            rows.map(r=>date(r.date)),[{label:code,data:rows.map(r=>parseWorldAthleticsMark(code,r.mark))}],{reverse:!!time},'line',rows);
        else body.append(muted('Keine vergleichbaren Leistungen vorhanden.'));
    }
    function showEvent(body,r) {
        const a=r.athlete;
        body.append(el('h2',fullName(a)),muted(info(r.competition,date(r.date),city(r))));
        const entries=r.componentValues || [];
        let sum=0;
        const results=table(['Disziplin','Leistung','Punkte'],names.map((name,i)=>{
            const value=entries[i];
            const score=value?points(value,i):null;
            sum+=score || 0;
            const cell=el('div',score==null?'–':score+' P');
            if (score!=null) cell.append(el('small',sum+' P','wk-cumulative'));
            return [name,value || '–',cell];
        }));
        const total=results.createTFoot().insertRow();
        total.insertCell().textContent='Gesamtpunktzahl';
        total.cells[0].colSpan=2;
        total.insertCell().textContent=+r.mark>0 ? r.mark+' P' : '–';
        body.append(results);
        if(complete(r)) {
            if(sum!==+r.mark) body.append(muted('Berechnete Summe weicht vom gemeldeten Ergebnis ab.'));
            body.append(button('Als Profil importieren',()=>{
                const link=athleteSnapshot(a)?.link || createWorldAthleticsIdentity(a);
                openProfileImportWindow({athlete:a,link,decathlon:r});
            }));
            chart(body,'Punkteverlauf',names,[{label:'Punkte',data:getCumulativePoints(entries.map(points))}]);
        } else body.append(muted('Kein vollständiger Erwachsenen-Zehnkampf. Import nicht möglich.'));
        body.append(button('Athlet ansehen',()=>person(a)));
    }

    function openResult(r) {
        const match=pool().find(e=>sameResult(e,r) || (r.athlete.id===e.athlete.id &&
            String(e.mark)===String(r.mark) && Math.abs(Date.parse(e.date)-Date.parse(r.date))<3*day));
        if(r.historical) person(r.athlete);
        else if(match) go({event:match});
        else person(r.athlete,r);
    }
    function dataset() {
        // A valid final score needs neither a meet ID nor all ten component marks.
        // PB, results and championship feeds may identify the same meet differently.
        const rows=new Map();
        const limits=new Map(bests);
        const add=(r,athlete=r.athlete)=>{
            if(!athlete?.id || !r.date || r.location?.indoor || r.legal===false ||
                (!r.historical && r.disciplineCode!=='DEC') || !parseWorldAthleticsMark('DEC',r.mark)) return;
            const date=r.date.slice(0,10);
            const limit=limits.get(athlete.id);
            if(!r.historical && limit && date<=(limit.asOf || knowledgeSeed.bestsDate) && +r.mark>+limit.mark) return;
            const key=athlete.id+':'+date;
            const previous=rows.get(key);
            if(previous && +previous.mark===+r.mark) return;
            rows.set(key,{...r,date,athlete,mark:String(r.mark)});
        };
        const profiles=[...cache.values()].filter(item=>item.data?.athlete && Array.isArray(item.data.results));
        for(const {data,time} of profiles) {
            const a=data.athlete;
            const pb=a.personalbests?.find(r=>r.disciplineCode==='DEC' && r.legal!==false && +r.mark>0 && r.date);
            const asOf=new Date(time).toISOString().slice(0,10);
            if(pb && (!limits.has(a.id) || asOf>=knowledgeSeed.bestsDate)) limits.set(a.id,{...pb,athlete:a,asOf});
        }
        for(const r of championships()) if(r.place>0) add(r);
        for(const r of marks) add(r);
        for(const r of pool()) add(r);
        for(const {data} of profiles) {
            for(const r of data.results) if(r.disciplineCode==='DEC' && r.legal===true) add(r,data.athlete);
        }
        for(const pb of limits.values()) add(pb);
        return [...rows.values()].sort((a,b)=>b.mark-a.mark);
    }
    function showRecords(body,id) {
        const page=state.page || 0;
        body.append(switcher(['Zehnkampf','Disziplinen','Bestenliste'],page,page=>{
            state={tab:1,page};
            render();
        }));
        if (page===2) return leaderboard(body);
        const saved=cache.get('records');
        const rows=saved?.data || records;
        refresh(body,id,'records',loadRecords);
        if(!saved) body.append(muted('Offline-Auswahl vom 22.12.2026'));
        if(!page) {
            for(const group of [1,12,9,6,4]) {
                for(const r of rows.filter(r=>r.group===group && (group!==4 || +r.date.slice(0,4)===year()))) {
                    body.append(el('h3',groups[group]),line(fullName(r.athlete),info(r.athlete.country,city(r),date(r.date)),r.mark+' P',()=>openResult(r)));
                }
            }
            // The records endpoint has no national category. Only accept explicit record flags.
            const german=pool().find(r=>r.athlete.country==='GER' && r.legal===true &&
                ((r.athlete.id===14739745 && +r.mark===8961) || r.records?.includes('NR')));
            if(german) body.append(el('h3','Deutscher Rekord'),line(fullName(german.athlete),info(city(german),date(german.date)),german.mark+' P',()=>go({event:german})));
            return;
        }
        body.append(el('h3','Mehrkampfbestleistungen · Freiluft'));
        let total=0, count=0;
        codes.forEach((code,i)=>{
            const matches=rows.filter(r=>r.group===20 && r.disciplineCode===code);
            // The API groups indoor heptathlon and outdoor decathlon marks together.
            if (!matches.length && code==='HJ') matches.push({
                mark:'2.28', date:'2017-04-07', location:{city:'Kalifornien'},
                athlete:{id:14174346,firstname:'Derek',lastname:'Drouin',country:'CAN'}
            });
            if(!matches.length) return body.append(line(names[i],'Keine Freiluftangabe','–'));
            const sorted=matches.sort((a,b)=>(parseWorldAthleticsMark(code,a.mark)-parseWorldAthleticsMark(code,b.mark))*(WORLD_ATHLETICS_DISCIPLINES[code].isTime?1:-1));
            const best=sorted[0];
            const value=formatWorldAthleticsMark(code,parseWorldAthleticsMark(code,best.mark));
            if(value) { total+=points(value,i); count++; }
            for(const r of sorted.filter(r=>r.mark===best.mark)) {
                body.append(line(names[i],info(fullName(r.athlete),r.athlete.country,city(r),date(r.date)),value,
                    ()=>person(r.athlete)));
            }
        });
        body.append(line('Theoretische Punktzahl',count+' von 10 Disziplinen',count===10?total+' P':'–'));
    }
    function decathlonRank(a) {
        const match=a.currentWorldRankings?.find(r=>/\bdecathlon\b/i.test(r.eventGroup));
        return +match?.place>0 ? Number(match.place) : null;
    }

    async function worldRank(a) {
        const athlete=cache.get(a.id);
        if(athlete && Date.now()-athlete.time<day && 'worldRank' in athlete.data.athlete) {
            return athlete.data.athlete.worldRank;
        }
        const key='rank:'+a.id;
        const saved=cache.get(key);
        if(saved && Date.now()-saved.time<day) return saved.data;
        return request(key,async()=>decathlonRank(await fetchWorldAthleticsJson('/athletes/'+a.id)));
    }

    function leaderboard(body) {
        body.append(switcher(['Athleten','Leistungen'],state.all || 0,all=>change({all,year:''})));
        // Historical scores are comparable within their edition, not with modern totals.
        const rows=dataset().filter(r=>r.legal!==false);
        const period=yearSelect(rows,'Zeitraum');
        const filtered=rows.filter(r=>state.year ? r.date.startsWith(state.year) : !r.historical);
        const seen=new Set();
        const field=filtered.filter(r=>state.all || (!seen.has(r.athlete.id) && seen.add(r.athlete.id)));
        // Rank before applying the name filter. Equal marks share their rank.
        const ranked=field.map((r,i)=>({r,rank:i+1,name:normalizeWorldAthleticsSearchText(fullName(r.athlete))}));
        for(let i=1;i<ranked.length;i++) {
            if(+field[i].mark===+field[i-1].mark) ranked[i].rank=ranked[i-1].rank;
        }
        const input=el('input');
        input.type='search';
        input.placeholder='Zehnkämpfer suchen';
        input.setAttribute('aria-label','In der Bestenliste und bei World Athletics suchen');
        input.value=state.term || '';
        const results=el('div');
        const remote=el('div');
        remote.setAttribute('aria-live','polite');
        const tools=el('div',null,'wk-search-tools');
        tools.append(input,period);
        if(state.year) {
            const reset=button('×',()=>change({year:''}),'wk-reset');
            reset.title='Jahresfilter zurücksetzen';
            reset.setAttribute('aria-label',reset.title);
            tools.append(reset);
        }
        body.append(tools);
        if(state.year && state.year<'1985') body.append(muted('Historische Punktewertung · Nicht in der Gesamtbestenliste enthalten.'));
        body.append(remote,results);
        let timer,revision=0;
        function update() {
            clearTimeout(timer);
            const id=++revision;
            const valid=()=>id===revision && active() && input.isConnected;
            results.replaceChildren();
            remote.replaceChildren();
            state.term=input.value;
            const term=normalizeWorldAthleticsSearchText(input.value);
            const matches=ranked.filter(item=>item.name.includes(term));
            if(!matches.length) results.append(muted('Kein Eintrag in dieser Bestenliste.'));
            paginate(results,matches,({r,rank})=>line(rank+'. '+fullName(r.athlete),
                info(r.athlete.country,city(r),date(r.date)),r.mark+' P',()=>openResult(r)));
            if(term.length<2) return;
            const details=el('details');
            details.open=matches.length<=3;
            const status=el('summary','World Athletics wird durchsucht …');
            details.append(status);
            remote.append(details);
            timer=setTimeout(async()=>{
                if(!valid()) return;
                try {
                    const athletes=await searchWorldAthleticsDecathletes(input.value.trim(),5);
                    if(!valid()) return;
                    if(!athletes.length) return remote.replaceChildren();
                    status.textContent='World Athletics · Aktueller Weltrang';
                    if(matches.length) results.prepend(el('h3','Bestenliste'));
                    for(const a of athletes) {
                        const row=line(fullName(a),a.country,'…',()=>person(a));
                        details.append(row);
                        const value=row.querySelector('strong');
                        worldRank(a).then(rank=>{
                            if(valid()) value.textContent=rank ? 'Platz '+rank : 'Nicht gelistet';
                        }).catch(()=>{ if(valid()) value.textContent='Nicht abrufbar'; });
                    }
                } catch {
                    if(valid()) remote.replaceChildren(muted('World Athletics ist gerade nicht erreichbar.'));
                }
            },300);
        }
        input.oninput=()=>{state.limit=25;update();};
        update();
    }
    function statistics(body) {
        const page=state.page || 0;
        body.append(switcher(['Zwischenstand','Medaillen'],page,page=>change({page})));
        if(page===1) return medals(body);
        const stage=state.stage || '5';
        const options=names.slice(0,9).map((name,i)=>
            [String(i+1),'Nach '+(i+1)+'. Disziplin · '+name+(i===4?' (Tag 1)':'')]);
        options.push(['day2','Nur Tag 2']);
        body.append(select('Zwischenstand',options,stage,stage=>change({stage})));
        const [start,end]=stage==='day2' ? [5,10] : [0,Number(stage)];
        const results=pool().filter(r=>r.legal!==false).map(r=>({
            r, score:getTotalPointsFromResults(r.componentValues.map(points).slice(start,end))
        })).sort((a,b)=>b.score-a.score);
        paginate(body,results,({r,score},i)=>line((i+1)+'. '+fullName(r.athlete),
            info(city(r),r.date.slice(0,4),'Endstand '+r.mark+' P'),score+' P',()=>go({event:r})));
    }
    function medals(body) {
        const index=state.series || 0;
        const group=['OS','WM','EM'][index];
        body.append(switcher(['Olympia','WM','EM'],index,series=>change({series,shown:3,expanded:new Set()})));
        const events=new Map();
        for(const row of championships().filter(r=>r.category===group)) {
            if(!events.has(row.competitionId)) events.set(row.competitionId,[]);
            events.get(row.competitionId).push(row);
        }
        const sorted=[...events.values()].sort((a,b)=>Date.parse(b[0].date)-Date.parse(a[0].date));
        const labels=['Gold','Silber','Bronze'];
        const shown=state.shown || 3;
        body.append(muted(Math.min(shown,sorted.length)+' von '+sorted.length+' Wettkämpfen'));
        const expanded=state.expanded ??= new Set();
        for(const rows of sorted.slice(0,shown)) {
            rows.sort((a,b)=>(a.place || Infinity)-(b.place || Infinity));
            const first=rows[0];
            const title=info(city(first),first.date.slice(0,4));
            body.append(el('h3',title));
            const note=info(first.historical?'Historische Punktewertung':'',rows.length===3?'Nur Podium':'');
            if(note) body.append(muted(note));
            const rest=el('div');
            rest.id='final-'+first.competitionId;
            for(const r of rows) {
                const podium=r.place>0 && r.place<=3;
                const sub=info(podium?labels[r.place-1]:r.place ? 'Platz '+r.place : 'Ohne Platzierung',r.athlete.country);
                const row=line(fullName(r.athlete),sub,r.mark ? r.mark+' P':'–',
                    ()=>r.place && +r.mark>0 ? openResult(r) : person(r.athlete));
                (podium ? body : rest).append(row);
            }
            if(!rest.childElementCount) continue;
            const toggle=button('',()=>{
                if(rest.hidden) expanded.add(first.competitionId);
                else expanded.delete(first.competitionId);
                sync();
            },'wk-toggle');
            toggle.setAttribute('aria-controls',rest.id);
            function sync() {
                rest.hidden=!expanded.has(first.competitionId);
                toggle.textContent=rest.hidden?'Gesamtergebnis anzeigen':'Nur Medaillengewinner';
                toggle.setAttribute('aria-expanded',String(!rest.hidden));
                toggle.setAttribute('aria-label',toggle.textContent+' · '+title);
            }
            sync();
            body.append(toggle,rest);
        }
        if(shown<sorted.length) body.append(button('Weitere anzeigen ('+(sorted.length-shown)+')',()=>{
            state.shown=shown+3;
            state.y=scroll();
            render();
        }));
    }
    function rules(body) {
        const img=el('img',null,'wk-book');
        img.src='imgs/Faustregeln.png';
        img.alt='Faustregeln für den Zehnkampf';
        body.append(img);
    }
    function resumeKnowledge() {
        if(!active() || syncing || state.tab===3 || document.hidden || !navigator.onLine) return;
        const key=state.person?.id || (state.tab===1 && state.page!==2 ? 'records' : null);
        if(key && Date.now()-(cache.get(key)?.time || 0)>=day && !root.querySelector('input:focus')) {
            state.y=scroll();
            render();
        } else refreshChampionships();
    }
    window.addEventListener('online',()=>{lastAttempt=0;resumeKnowledge();});
    document.addEventListener('visibilitychange',resumeKnowledge);
    setInterval(resumeKnowledge,3600000);
    window.knowledgeSync = async () => {
        if(!active() || syncing) return;
        if(state.tab===3) return showAppToast('Die Faustregeln sind lokal gespeichert.');
        syncing=true;
        const key=state.person?.id || state.event?.athlete.id;
        setWorldAthleticsSyncButtonState(true);
        try {
            await ready;
            lastAttempt=Date.now();
            const jobs=[loadRecords(),...Object.keys(series).map(loadSeries)];
            if(key) jobs.push(loadAthlete(key));
            const results=await Promise.allSettled(jobs);
            const count=results.filter(r=>r.status==='fulfilled').length;
            if(active() && state.tab!==3) {
                if(state.event) {
                    const match=cache.get(key)?.data?.decathlons?.find(r=>keyOf(r)===keyOf(state.event));
                    if(match && complete(match)) state.event=match;
                }
                delete state.matches;
                state.y=scroll();
                render();
                showAppToast(count===jobs.length?'Wissensdaten aktualisiert.':count?'Teilweise aktualisiert. Gespeicherte Daten bleiben verfügbar.':'Aktualisierung nicht möglich. Gespeicherte Daten bleiben erhalten.');
            }
        } finally {
            syncing=false;
            setWorldAthleticsSyncButtonState(false);
        }
    };
})();

