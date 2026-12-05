import React from "react";

const WEEKS = [
  {label:"W1",recorded:122,planned:150},
  {label:"W2",recorded:154,planned:165},
  {label:"W3",recorded:172,planned:190},
  {label:"W4",recorded:124,planned:140},
  {label:"W5",recorded:188,planned:200},
  {label:"W6",recorded:205,planned:220},
  {label:"W7",recorded:195,planned:210},
  {label:"W8",recorded:226,planned:235},
];
const maxMinutes=260;

export default function ProductPreview(){
 return (
  <figure className="min-w-0 overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-sm">
    <figcaption className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.13em] text-primary">Inside the training picture</p>
        <p className="mt-1 font-heading text-lg font-semibold tracking-tight">Eight weeks of training</p>
      </div>
      <span className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground">Illustrative data</span>
    </figcaption>
    <div className="p-5 sm:p-6">
      <div className="grid grid-cols-2 gap-3 border-b border-border pb-5">
        <div>
          <p className="text-xs text-muted-foreground">Recorded this week</p>
          <p className="mt-1 font-heading text-3xl font-semibold tracking-tight tabular-nums">226 <span className="text-sm font-normal text-muted-foreground">min</span></p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Planned this week</p>
          <p className="mt-1 font-heading text-3xl font-semibold tracking-tight tabular-nums">235 <span className="text-sm font-normal text-muted-foreground">min</span></p>
        </div>
      </div>
      <div className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Training time</h3>
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-primary"/> Recorded</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-muted-foreground/30"/> Planned</span>
          </div>
        </div>
        <div aria-hidden="true" className="mt-4 grid grid-cols-8 gap-1.5 sm:gap-3">
          {WEEKS.map(({label,recorded,planned})=>(
            <div key={label} className="min-w-0 text-center">
              <div className="relative h-28 border-b border-border sm:h-36">
                <span className="absolute inset-x-[15%] bottom-0 block rounded-t-sm bg-muted-foreground/20"
                  style={{height:`${planned/maxMinutes*100}%`}}/>
                <span className="absolute inset-x-[29%] bottom-0 block rounded-t-sm bg-primary"
                  style={{height:`${recorded/maxMinutes*100}%`}}/>
              </div>
              <span className="mt-2 block font-mono text-[10px] text-muted-foreground">{label}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-5 rounded-lg bg-secondary/55 px-4 py-3">
        <p className="text-xs font-semibold">What this example tells you</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Saved training time increased across these weeks. That describes recorded activity, not a measured improvement in fitness or readiness.</p>
      </div>
      <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">Illustrative numbers only, not a screenshot of live athlete data or a fitness prediction.</p>
    </div>
    <div className="sr-only">
      <table>
        <caption>Illustrative weekly planned and recorded training minutes</caption>
        <thead><tr><th scope="col">Week</th><th scope="col">Recorded minutes</th><th scope="col">Planned minutes</th></tr></thead>
        <tbody>{WEEKS.map(({label,recorded,planned})=><tr key={label}><th scope="row">{label}</th><td>{recorded}</td><td>{planned}</td></tr>)}</tbody>
      </table>
    </div>
  </figure>
 );
}
