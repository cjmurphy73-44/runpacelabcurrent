import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WearableSyncBar from '../WearableSyncBar';

const mocks=vi.hoisted(()=>({
  user:{id:'owner-ui-test'}, invoke:vi.fn(), toast:vi.fn(),
}));
vi.mock('@/api/base44Client',()=>({base44:{functions:{invoke:mocks.invoke}}}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:mocks.user})}));
vi.mock('@/components/ui/use-toast',()=>({useToast:()=>({toast:mocks.toast})}));
vi.mock('@/components/dashboard/ConnectionHealthBanner',()=>({
  default:()=>null,
}));

function renderBar(onSynced=vi.fn()) {
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const invalidate=vi.spyOn(client,'invalidateQueries');
  render(<QueryClientProvider client={client}><MemoryRouter><WearableSyncBar onSynced={onSynced}/></MemoryRouter></QueryClientProvider>);
  return {client,invalidate,onSynced};
}
const connected={connected:true,needs_reconnect:false,last_sync_at:null};

describe('Wearable SyncBar reliability',()=>{
  beforeEach(()=>{mocks.invoke.mockReset();mocks.toast.mockReset();});
  afterEach(cleanup);
  it('shows connection and sync history separately for each provider', async () => {
    mocks.invoke.mockImplementation(async fn => ({ data: fn === 'corosSync'
      ? { ...connected, last_sync_at: '2026-11-29T12:00:00Z', last_error: 'Partial sync' }
      : fn === 'garminSync' ? connected : { connected: false, needs_reconnect: false },
    }));
    renderBar();
    const devices = within(await screen.findByRole('list', { name: 'Connected devices' }));
    expect(devices.getByText('COROS connected')).toBeTruthy();
    expect(devices.getByText('Garmin connected')).toBeTruthy();
    expect(devices.getByText('Last sync reported an issue')).toBeTruthy();
    expect(devices.getByText('Waiting for the first sync')).toBeTruthy();
  });

  it('routes archive-only issues to workouts instead of device settings', async () => {
    mocks.invoke.mockImplementation(async (fn, body) => {
      if (body.action === 'status') return { data: fn === 'corosSync' ? connected : { connected: false } };
      if (body.action === 'sync_historical') return { data: {
        success: false, outcome: 'partial', imported: 1, errors: 1, archive_unavailable: 1,
        error_messages: ['Some COROS original recordings could not be verified after saving.'],
      } };
      return { data: { success: true, imported: 15 } };
    });
    renderBar();
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    const alert = within(await screen.findByRole('status', { name: 'Original recording needs attention' }));
    expect(alert.getByRole('link', { name: 'Review workouts' }).getAttribute('href')).toBe('/workouts');
    expect(alert.queryByText('Check device connections')).toBeNull();
  });

  it('does not show up to date on HTTP 200 with a failed COROS partial sync',async()=>{
    mocks.invoke.mockImplementation(async (fn, body)=>{
      if(body.action==='status') return {data:fn==='corosSync'?connected:{connected:false,needs_reconnect:false}};
      if(body.action==='sync_historical') return {data:{success:false,outcome:'partial',imported:0,errors:1}};
      return {data:{success:true,imported:0}};
    });
    renderBar();
    fireEvent.click(await screen.findByRole('button',{name:/sync now/i}));
    expect(await screen.findByRole("status",{name:"Device sync needs attention"})).toBeTruthy();
    expect(screen.getByText(/No new workouts or recovery days were confirmed/)).toBeTruthy();
    expect(mocks.toast).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Why was it incomplete?"));
    expect(screen.getByText(/COROS workout sync incomplete/)).toBeTruthy();
  });
  it('retains an earlier provider sync issue on a fresh dashboard without exposing raw server details',async()=>{
    mocks.invoke.mockImplementation(async(fn,body)=>{
      if(body.action==='status')return {data:fn==='corosSync'?
        {...connected,last_error:'private backend response detail'}:
        {connected:false,needs_reconnect:false}};
      return {data:{success:true,imported:0}};
    });
    renderBar();
    expect(await screen.findByText(/COROS reported an earlier sync issue/)).toBeTruthy();
    expect(screen.queryByText(/private backend response detail/)).toBeNull();
    expect(screen.getByRole('link',{name:'Review device'}).getAttribute('href')).toBe('/import#devices');
  });
  it('refreshes evidence when only COROS recovery data is imported',async()=>{
    mocks.invoke.mockImplementation(async (fn, body)=>{
      if(body.action==='status') return {data:fn==='corosSync'?connected:{connected:false}};
      if(body.action==='sync_recovery') return {data:{success:true,imported:2}};
      return {data:{success:true,imported:0}};
    });
    const state=renderBar();
    fireEvent.click(await screen.findByRole('button',{name:/sync now/i}));
    await waitFor(()=>expect(state.onSynced).toHaveBeenCalledTimes(1));
    expect(state.invalidate).toHaveBeenCalledWith({queryKey:['athlete-understanding-readonly-v5']});
    expect(mocks.toast.mock.calls.at(-1)[0].title).toMatch(/2 recovery/);
  });
  it('refreshes evidence after partially successful workouts and warns instead of claiming success',async()=>{
    mocks.invoke.mockImplementation(async (fn,body)=>{
      if(body.action==='status') return {data:fn==='garminSync'?connected:{connected:false}};
      return {data:{success:false,outcome:'partial',imported:2,errors:1}};
    });
    const state=renderBar();
    fireEvent.click(await screen.findByRole('button',{name:/sync now/i}));
    await waitFor(()=>expect(state.onSynced).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("status",{name:"Device sync needs attention"})).toBeTruthy();
    expect(screen.getByText(/2 workouts reported imported/)).toBeTruthy();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
});