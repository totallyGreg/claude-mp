/**
 * `ofo projects review --load`: how many reviews fall in each coming week. Pure: the CLI reads every project with a
 * next review date, and this counts them by week, repeating each project at its review interval as if every review
 * were done on its date. No OmniFocus, no I/O.
 */
const DAYS = { days: 1, weeks: 7, months: 30.4375, years: 365.25 };
function addInterval(d, steps, unit) {
    const out = new Date(d);
    if (unit === 'months')
        out.setMonth(out.getMonth() + steps);
    else if (unit === 'years')
        out.setFullYear(out.getFullYear() + steps);
    else
        out.setDate(out.getDate() + steps * (unit === 'weeks' ? 7 : 1));
    return out;
}
function day(d) {
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
/** Monday 00:00 local of the week holding d. */
function mondayOf(d) {
    const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
    return m;
}
export function reviewLoad(rows, nowIso, weeks) {
    const now = new Date(nowIso);
    const start = mondayOf(now);
    const end = new Date(start);
    end.setDate(end.getDate() + weeks * 7);
    const buckets = Array.from({ length: weeks }, (_, i) => {
        const d = new Date(start);
        d.setDate(d.getDate() + i * 7);
        return { week: day(d), n: 0 };
    });
    let overdue = 0, steady = 0, onHold = 0;
    const noInterval = [];
    for (const r of rows) {
        if (!r.nextReviewDate)
            continue;
        if (/OnHold/i.test(r.status))
            onHold++;
        const iv = r.reviewInterval && DAYS[r.reviewInterval.unit] && r.reviewInterval.steps > 0 ? r.reviewInterval : null;
        if (iv)
            steady += 7 / (iv.steps * DAYS[iv.unit]);
        else
            noInterval.push(r.id);
        let due = new Date(r.nextReviewDate);
        if (due <= now) {
            overdue++;
            due = now;
        } // a review made now
        while (due < end) {
            const i = Math.floor((mondayOf(due).getTime() - start.getTime()) / (7 * 86_400_000) + 0.5);
            buckets[i].n++;
            if (!iv)
                break;
            due = addInterval(due, iv.steps, iv.unit);
        }
    }
    return { weeks: buckets, overdue, projects: rows.filter((r) => r.nextReviewDate).length, onHold, steadyPerWeek: Math.round(steady * 10) / 10, noInterval };
}
