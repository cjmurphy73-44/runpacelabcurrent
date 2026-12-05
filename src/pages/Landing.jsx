import React from "react";
import { Link, Navigate } from "react-router-dom";
import { Activity, ArrowRight, BarChart3, CheckCircle2, Compass, Layers3, ShieldCheck, Upload } from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import ProductPreview from "@/components/landing/ProductPreview";
import PublicFooter from "@/components/layout/PublicFooter";
import ThemeToggle from "@/components/layout/ThemeToggle";

const JOURNEY = [
  {
    number: "01", icon: Upload, title: "Start with what you recorded",
    detail: "Connect a supported service, import a FIT or TCX file, or log a session. Keep the original workout at the centre of the analysis.",
  },
  {
    number: "02", icon: BarChart3, title: "Understand your training",
    detail: "Explore sport-specific sessions, recorded load, trends and recovery observations. See the difference between measured data and estimates.",
  },
  {
    number: "03", icon: Compass, title: "Make your next session count",
    detail: "Review your plan beside completed training. Ask the coach for a grounded explanation, with changes left in your control.",
  },
];

const SPORTS = [
  { label: "Running", detail: "Pace, effort and long-term progression", mark: "01" },
  { label: "Cycling", detail: "Power, speed and recorded workload", mark: "02" },
  { label: "Swimming", detail: "Distance, pace and session context", mark: "03" },
  { label: "Triathlon", detail: "Multiple disciplines, one training history", mark: "04" },
];

export default function Landing() {
  const { user, isAuthenticated, authChecked, isLoadingAuth } = useAuth();

  if (!authChecked || isLoadingAuth) {
    return <div role="status" className="flex min-h-dvh items-center justify-center text-muted-foreground">Checking your session…</div>;
  }
  if (isAuthenticated && user) return <Navigate to="/app" replace />;

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <a href="#main-content" className="sr-only z-50 focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:rounded-md focus:bg-card focus:p-3">Skip to content</a>
      <header className="border-b border-border/75 bg-background/95 pt-safe">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-5 py-2.5 sm:px-8">
          <Link to="/" className="inline-flex min-h-11 items-center gap-2.5 font-heading text-base font-bold tracking-tight sm:text-lg">
            <Activity className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            TrainPaceLab
          </Link>
          <nav aria-label="Main navigation" className="flex items-center gap-1 sm:gap-3">
            <a href="#how-it-works" className="hidden min-h-11 items-center px-2 text-sm text-muted-foreground transition-colors hover:text-foreground md:inline-flex">How it works</a>
            <a href="#the-science" className="hidden min-h-11 items-center px-2 text-sm text-muted-foreground transition-colors hover:text-foreground md:inline-flex">Our approach</a>
            <ThemeToggle className="min-h-11 min-w-11" />
            <Button asChild variant="ghost" className="min-h-11 px-3 font-semibold"><Link to="/login">Sign in</Link></Button>
            <Button asChild size="sm" className="hidden min-h-10 rounded-md font-semibold sm:inline-flex"><Link to="/register">Get started <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" /></Link></Button>
          </nav>
        </div>
      </header>

      <main id="main-content">
        <section aria-labelledby="landing-title" className="relative isolate overflow-hidden bg-[#0a121e] text-white">
          <picture aria-hidden="true" className="absolute inset-x-0 top-0 -z-20 block h-[19rem] md:h-[23rem] lg:inset-y-0 lg:left-[24%] lg:h-full">
            <source media="(max-width: 767px)" srcSet="/assets/landing-runner-mobile.webp" />
            <img src="/assets/landing-runner.webp" alt="" width="1536" height="1024" fetchPriority="high"
              className="h-full w-full object-cover object-[65%_35%] lg:object-[center_12%]" />
          </picture>
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[linear-gradient(180deg,rgba(10,18,30,0.06)_4rem,rgba(10,18,30,0.35)_12rem,#0a121e_19rem)] lg:bg-[linear-gradient(90deg,#0a121e_8%,rgba(10,18,30,0.97)_27%,rgba(10,18,30,0.6)_55%,rgba(10,18,30,0.1)_100%)]" />
          <div className="mx-auto flex max-w-7xl items-center px-5 pb-14 pt-[15.5rem] sm:px-8 sm:pb-16 md:pt-[19rem] lg:min-h-[38rem] lg:py-24">
            <div className="max-w-[43rem]">
              <p className="mb-5 inline-flex items-center gap-2 border-l-2 border-blue-400 pl-3 text-xs font-semibold uppercase tracking-[0.18em] text-blue-200">Endurance training, understood</p>
              <h1 id="landing-title" className="max-w-[14ch] font-heading text-[clamp(2.7rem,6.2vw,5.5rem)] font-bold leading-[1.04] tracking-[-0.06em]">
                Understand your training. <span className="text-blue-200">Own your progress.</span>
              </h1>
              <p className="mt-6 max-w-[34rem] text-base leading-[1.7] text-slate-200 sm:text-lg">
                One place for your workouts, training plan and the numbers behind your progress.
                Built to help you see what you did, understand what changed and decide what comes next.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Button asChild className="min-h-12 rounded-md bg-blue-100 px-6 font-bold text-slate-950 shadow-none hover:bg-white focus-visible:ring-blue-200">
                  <Link to="/register">Start your training history <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" /></Link>
                </Button>
                <a href="#how-it-works" className="inline-flex min-h-12 items-center gap-2 px-2 text-sm font-medium text-white underline-offset-4 hover:underline">
                  See how it works <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
              <p className="mt-5 text-xs text-slate-300">Start with saved workouts. Add connected services and deeper analysis as you go.</p>
            </div>
          </div>
          <div className="border-t border-white/15 bg-[#0a121e]/70">
            <div className="mx-auto flex max-w-7xl flex-wrap gap-x-7 gap-y-2 px-5 py-4 text-xs font-medium tracking-wide text-slate-300 sm:px-8">
              <span>Running</span><span>Cycling</span><span>Swimming</span><span>Triathlon</span>
              <span className="hidden text-slate-500 sm:inline">One athlete. One connected picture.</span>
            </div>
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="workflow-title" className="mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-20">
          <div className="max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">The athlete journey</p>
            <h2 id="workflow-title" className="mt-3 font-heading text-3xl font-bold leading-tight tracking-[-0.045em] sm:text-5xl">From another workout to a clearer picture.</h2>
            <p className="mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground">Training is more than a score. Bring your sessions together, see the context and keep the decisions yours.</p>
          </div>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {JOURNEY.map(({number,icon:Icon,title,detail})=>(
              <div key={number} className="rounded-xl border border-border bg-card p-6 shadow-sm">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-sm text-muted-foreground">{number} / 03</span>
                  <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
                </div>
                <h3 className="mt-8 font-heading text-xl font-semibold tracking-tight">{title}</h3>
                <p className="mt-3 text-sm leading-[1.7] text-muted-foreground">{detail}</p>
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="product-title" className="border-y border-border bg-secondary/30">
          <div className="mx-auto grid max-w-7xl items-center gap-10 px-5 py-14 sm:px-8 sm:py-20 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
            <div className="max-w-xl">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">The training picture</p>
              <h2 id="product-title" className="mt-3 font-heading text-3xl font-bold tracking-[-0.045em] sm:text-4xl">Useful insight, not another wall of numbers.</h2>
              <p className="mt-5 text-base leading-[1.75] text-muted-foreground">
                See your recorded training over time, understand the source of each metric and review what the numbers can support.
                Your plan and recent sessions sit alongside that evidence.
              </p>
              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                Missing streams stay missing. Estimates are labelled. Your next decision should have context, not false certainty.
              </p>
              <Link to="/register?returnTo=%2Fimport" className="mt-5 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary underline-offset-4 hover:underline">
                Bring in your first workout <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
            <ProductPreview />
          </div>
        </section>

        <section aria-labelledby="sports-title" className="mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-20">
          <div className="max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Built for endurance</p>
            <h2 id="sports-title" className="mt-3 font-heading text-3xl font-bold tracking-[-0.045em] sm:text-4xl">Different sports. The right context for each.</h2>
            <p className="mt-4 text-base leading-relaxed text-muted-foreground">Running pace is not cycling power. Swim splits are not running splits. TrainPaceLab respects the differences while giving you one place to follow your work.</p>
          </div>
          <div className="mt-9 grid gap-3 sm:grid-cols-2">
            {SPORTS.map(({label,detail,mark})=>(
              <div key={label} className="group flex min-h-[10rem] items-end justify-between gap-4 overflow-hidden rounded-xl border border-border bg-card px-6 py-6 transition-colors hover:border-primary/40">
                <div>
                  <p className="font-mono text-xs text-muted-foreground">{mark} / ENDURANCE</p>
                  <h3 className="mt-4 font-heading text-2xl font-semibold tracking-tight">{label}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{detail}</p>
                </div>
                <Activity className="h-7 w-7 shrink-0 text-primary/60" aria-hidden="true" />
              </div>
            ))}
          </div>
        </section>

        <section id="the-science" aria-labelledby="science-title" className="border-y border-border bg-secondary/25">
          <div className="mx-auto grid max-w-7xl gap-8 px-5 py-16 sm:px-8 sm:py-20 lg:grid-cols-[1fr_0.85fr] lg:gap-16">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary">Evidence before explanation</p>
              <h2 id="science-title" className="mt-3 max-w-[19ch] font-heading text-3xl font-bold tracking-[-0.045em] sm:text-4xl">The maths should help you understand, not ask for blind trust.</h2>
              <p className="mt-5 max-w-xl text-base leading-[1.75] text-muted-foreground">
                Training load, pace and recovery observations are useful when you can see where they came from.
                TrainPaceLab separates recorded measurements, modelled estimates and unavailable evidence.
              </p>
            </div>
            <div className="grid content-center gap-4">
              <div className="flex items-start gap-4 rounded-lg border border-border bg-card p-5">
                <Layers3 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <div><h3 className="font-semibold">Sport-specific analysis</h3><p className="mt-1 text-sm leading-relaxed text-muted-foreground">Pace, power and workload stay in their proper units and context.</p></div>
              </div>
              <div className="flex items-start gap-4 rounded-lg border border-border bg-card p-5">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <div><h3 className="font-semibold">Clear source quality</h3><p className="mt-1 text-sm leading-relaxed text-muted-foreground">Know when an observation comes from a recording, a summary or a calculation.</p></div>
              </div>
              <div className="flex items-start gap-4 rounded-lg border border-border bg-card p-5">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                <div><h3 className="font-semibold">Your decisions remain yours</h3><p className="mt-1 text-sm leading-relaxed text-muted-foreground">Review explanations and proposed plan changes before acting on them.</p></div>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="final-title" className="mx-auto max-w-7xl px-5 py-16 sm:px-8 sm:py-20">
          <div className="rounded-2xl bg-[#0a121e] px-6 py-10 text-white sm:px-10 sm:py-12">
            <div className="flex flex-wrap items-end justify-between gap-7">
              <div className="max-w-[39rem]">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-blue-200">Your training starts here</p>
                <h2 id="final-title" className="mt-3 font-heading text-3xl font-bold leading-tight tracking-[-0.045em] sm:text-4xl">Make sense of the work you're putting in.</h2>
                <p className="mt-4 text-sm leading-relaxed text-slate-300 sm:text-base">Create your training history, explore your workouts and build a clearer view of your progress. You can start with a manual log or file import.</p>
              </div>
              <Button asChild className="min-h-12 rounded-md bg-blue-100 px-6 font-semibold text-slate-950 hover:bg-white">
                <Link to="/register">Create your account <ArrowRight className="ml-1 h-4 w-4" aria-hidden="true" /></Link>
              </Button>
            </div>
          </div>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
