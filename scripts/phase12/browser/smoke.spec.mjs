import {test,expect} from '@playwright/test';
const password=process.env.CLIENTSPHERE_E2E_PASSWORD;
test('demo admin can sign in, view all sections and sign out',async({page})=>{
 if(!password)throw Error('Set CLIENTSPHERE_E2E_PASSWORD before running browser tests');
 await page.goto('/');
 await expect(page.getByRole('heading',{name:'Welcome back'})).toBeVisible();
 await page.getByLabel('Organization').fill('clientsphere-demo');
 await page.getByLabel('Email').fill('admin@clientsphere.example');
 await page.getByLabel('Password').fill(password);
 await page.getByRole('button',{name:'Sign in',exact:true}).click();
 const nav=page.getByRole('navigation',{name:'Workspace'});
 await expect(nav).toBeVisible();
 await expect(page.getByText('Accessible leads',{exact:true})).toBeVisible({timeout:20000});
 for(const name of ['Leads','Contacts','Companies','Pipeline','Activities','Tasks','Imports','Automation','Integrations','Assistant']){
  await nav.getByRole('button',{name,exact:true}).click();
  await expect(page.getByRole('heading',{name,exact:true,level:1})).toBeVisible();
 }
 await page.getByRole('button',{name:'Sign out'}).click();
 await expect(page.getByRole('heading',{name:'Welcome back'})).toBeVisible();
});
