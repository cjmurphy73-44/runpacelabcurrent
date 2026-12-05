import React from 'react';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {render,screen,cleanup} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
const sources=vi.hoisted(()=>({metrics:vi.fn(),workouts:vi.fn()}));
vi.mock('@/services/providers/ServiceContext',()=>({useServices:()=>({
 dailyMetricsRepo:{filter:sources.metrics},workoutSessionRepo:{filter:sources.workouts},
})}));
import {FitnessProvider,useFitness} from '../FitnessContext';
function Status(){
 const v=useFitness();
 return <output data-testid="status">{JSON.stringify({
  failed:v.dataUnavailable,metrics:v.metricsUnavailable,
  workouts:v.sessionsUnavailable,complete:v.isFetched,
  metricCount:v.dailyMetrics.length,workoutCount:v.workoutSessions.length,
 })}</output>;
}
function mount(){
 const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 return render(<QueryClientProvider client={client}>
  <FitnessProvider athleteId="owner"><Status/></FitnessProvider>
 </QueryClientProvider>);
}
afterEach(cleanup);
beforeEach(()=>{
 sources.metrics.mockReset();sources.workouts.mockReset();
 window.localStorage.clear();
});
describe('one failed owner data source never becomes an apparently complete empty history',()=>{
 it('distinguishes failed recovery from a genuinely empty saved-workout response',async()=>{
  sources.metrics.mockRejectedValue(new Error('backend error private'));
  sources.workouts.mockResolvedValue([]);
  mount();
  expect(await screen.findByText(/"failed":true/)).toBeTruthy();
  const state=JSON.parse(screen.getByTestId('status').textContent);
  expect(state).toMatchObject({failed:true,metrics:true,workouts:false,
    complete:false,metricCount:0,workoutCount:0});
 });
 it('distinguishes failed workouts from healthy saved recovery',async()=>{
  sources.metrics.mockResolvedValue([{id:'m1',date:'2026-11-29',hrv:45}]);
  sources.workouts.mockRejectedValue(new Error('backend read failed'));
  mount();
  expect(await screen.findByText(/"failed":true/)).toBeTruthy();
  const state=JSON.parse(screen.getByTestId('status').textContent);
  expect(state).toMatchObject({failed:true,metrics:false,workouts:true,
    complete:false,metricCount:1,workoutCount:0});
 });
 it('reports a complete successful empty history as different from an outage',async()=>{
  sources.metrics.mockResolvedValue([]);sources.workouts.mockResolvedValue([]);
  mount();
  expect(await screen.findByText(/"complete":true/)).toBeTruthy();
  expect(JSON.parse(screen.getByTestId('status').textContent)).toMatchObject({
    failed:false,complete:true,metricCount:0,workoutCount:0});
 });
});
