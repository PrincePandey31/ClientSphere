import {describe,it,expect} from 'vitest';
import {sections,canEdit,listPath,money} from '../lib/contracts';
describe('CRM frontend contracts',()=>{
 it('restricts marketing navigation and writes',()=>{expect(sections('MARKETING')).not.toContain('Pipeline');expect(canEdit('MARKETING','Leads')).toBe(true);expect(canEdit('MARKETING','Contacts')).toBe(false)});
 it('restricts support navigation',()=>{expect(sections('SUPPORT')).toEqual(['Overview','Contacts','Companies']);expect(canEdit('SUPPORT','Contacts')).toBe(false)});
 it('enables sales navigation',()=>{expect(sections('CRM_ADMIN')).toContain('Imports');expect(sections('SALES_REP')).toContain('Tasks')});
 it('encodes search and uses supported pagination',()=>{expect(listPath('leads',25,'A & B')).toBe('/crm/leads?limit=25&offset=25&q=A+%26+B')});
 it('does not invent missing money',()=>{expect(money(undefined,'INR')).toBe('—');expect(money('250000','INR')).toContain('2,50,000')});
});
