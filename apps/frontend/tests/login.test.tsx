// @vitest-environment jsdom
import React from 'react';
import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,render,screen,fireEvent,waitFor} from '@testing-library/react';
import Home from '../app/page';
vi.mock('../lib/api',()=>({signIn:vi.fn(async()=>{throw new Error('Invalid or expired credentials')}),createClient:vi.fn()}));
afterEach(()=>{cleanup();vi.clearAllMocks()});
describe('login screen',()=>{
 it('shows the organization, email and password fields',()=>{render(<Home/>);expect(screen.getByLabelText('Organization')).toBeTruthy();expect(screen.getByLabelText('Email')).toBeTruthy();expect(screen.getByLabelText('Password')).toBeTruthy()});
 it('shows backend login errors without entering the workspace',async()=>{render(<Home/>);fireEvent.change(screen.getByLabelText('Email'),{target:{value:'admin@clientsphere.example'}});fireEvent.change(screen.getByLabelText('Password'),{target:{value:'wrong'}});fireEvent.submit(screen.getByRole('button',{name:'Sign in'}).closest('form')!);await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('Invalid or expired credentials'));});
});
