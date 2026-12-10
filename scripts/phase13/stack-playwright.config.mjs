import { defineConfig } from '@playwright/test';
export default defineConfig({testDir:'../phase12/browser',workers:1,retries:0,timeout:45000,reporter:'list',use:{baseURL:process.env.STACK_URL||'http://localhost:8091',browserName:'chromium',trace:'off',screenshot:'off',video:'off'}});
