import {defineConfig} from '@playwright/test';
export default defineConfig({testDir:'./browser',workers:1,retries:0,timeout:45000,reporter:'list',use:{baseURL:'http://localhost:3010',browserName:'chromium',trace:'off',screenshot:'off',video:'off'}});
