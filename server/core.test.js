import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPerson, normalizePhone, phoneLookupVariants, issueQrToken, validateQrToken, receiptCode, receiptHash, csvCell, validateArchiveTransition, validateDateRange, hasAdminAccess, canChangeStaffAccess } from './core.js';

process.env.QR_SIGNING_SECRET='unique-test-secret-longer-than-thirty-two-characters';

test('Kişi bilgileri ve telefon biçimi normalize edilir',()=>{
  assert.deepEqual(cleanPerson({firstName:' Ayşe  Nur ',lastName:'Yılmaz',phone:'0532 123 45 67'}),
    {firstName:'Ayşe Nur',lastName:'Yılmaz',phone:'+905321234567'});
});
test('Geçersiz telefon reddedilir',()=>{
  assert.throws(()=>cleanPerson({firstName:'Ali',lastName:'Kaya',phone:'123'}));
});
test('Farklı mobil telefon biçimleri aynı kayda işaret eder',()=>{
  for(const v of ['0532 123 45 67','+90 5321234567','905321234567','5321234567','00905321234567'])
    assert.equal(normalizePhone(v),'+905321234567');
  assert.deepEqual(phoneLookupVariants('0532 123 45 67'),
    ['+905321234567','05321234567','905321234567','5321234567','00905321234567']);
});
test('QR amaç ve süre doğrulaması yapılır',()=>{
  const now=Date.UTC(2026,10,8,12);
  const code=issueQrToken('entry',now);
  assert.equal(validateQrToken(code,'entry',now),true);
  assert.equal(validateQrToken(code,'exit',now),false);
  assert.equal(validateQrToken(code,'entry',now+61000),false);
});
test('Sahte QR reddedilir',()=>{
  const code=issueQrToken('exit');
  assert.equal(validateQrToken(code.slice(0,-5)+'abcde','exit'),false);
});
test('Okunabilir çıkış kodu kısa ve eşdeğer formatlarda geçerlidir',()=>{
  const code=receiptCode();
  assert.match(code,/^(?:[0-9A-F]{4}-){3}[0-9A-F]{4}$/);
  assert.equal(receiptHash(code),receiptHash(code.toLowerCase().replace(/-/g,'')));
  assert.notEqual(receiptCode(),code);
  assert.equal(receiptHash(code).length,64);
});
test('Eski base64url çıkış kodları değiştirilmeden hashlenir',()=>{
  const old='zQ70He4pm7k-qBaBsiRG-LlE';
  assert.equal(receiptHash(old),receiptHash(old));
  assert.notEqual(receiptHash(old),receiptHash(old.toUpperCase()));
});

test('CSV hücreleri Excel formül enjeksiyonuna karşı güvenli yazılır',()=>{
  assert.equal(csvCell('Ali "Test"'),'"Ali ""Test"""');
  assert.equal(csvCell('=1+1'),"\"'=1+1\"");
  assert.equal(csvCell('normal'),'"normal"');
});

test('Aktif ziyaretçi arşivlenemez; yalnızca çıkışı tamamlanan kayıt arşivlenir',()=>{
  const completed={exit_at:'2026-11-29 10:30:00',archived_at:null};
  assert.equal(validateArchiveTransition(completed,'archive'),true);
  assert.throws(()=>validateArchiveTransition({exit_at:null,archived_at:null},'archive'),e=>e.status===409);
  assert.throws(()=>validateArchiveTransition({...completed,archived_at:'2026-11-29 11:00:00'},'archive'),e=>e.status===409);
});
test('Arşivlenmiş kayıt geri yüklenebilir; arşivde olmayan kayıt geri yüklenemez',()=>{
  assert.equal(validateArchiveTransition({exit_at:'2026-11-29 10:30:00',archived_at:'2026-11-29 11:00:00'},'restore'),true);
  assert.throws(()=>validateArchiveTransition({exit_at:'2026-11-29 10:30:00',archived_at:null},'restore'),e=>e.status===409);
  assert.throws(()=>validateArchiveTransition(null,'restore'),e=>e.status===404);
});

test('Telefon alanındaki harfler reddedilir',()=>{
  assert.throws(()=>normalizePhone('0532ABC1234567'),e=>e.status===400);
  assert.throws(()=>cleanPerson({firstName:'Ali',lastName:'Kaya',phone:'0532xyz1234567'}),e=>e.status===400);
});
test('Telefon numarası boşluk ve ayraçlarla normalize edilir',()=>{
  assert.equal(normalizePhone('(0532) 123-45-67'),'+905321234567');
});
test('Yalnızca boşluk içeren ad ve soyad reddedilir',()=>{
  assert.throws(()=>cleanPerson({firstName:'   ',lastName:'Kaya',phone:'05321234567'}),e=>e.status===400);
  assert.throws(()=>cleanPerson({firstName:'Ali',lastName:'   ',phone:'05321234567'}),e=>e.status===400);
});
test('Ad ve soyad başındaki/sonundaki boşluklar temizlenir',()=>{
  assert.deepEqual(cleanPerson({firstName:'  Ayşe   Nur ',lastName:' Yılmaz  ',phone:'05321234567'}),
    {firstName:'Ayşe Nur',lastName:'Yılmaz',phone:'+905321234567'});
});
test('60 karakteri aşan ad veya soyad reddedilir',()=>{
  assert.throws(()=>cleanPerson({firstName:'A'.repeat(61),lastName:'Kaya',phone:'05321234567'}),e=>e.status===400);
});
test('QR token boş, bozuk veya farklı amaçlıysa geçersizdir',()=>{
  assert.equal(validateQrToken('', 'entry'),false);
  assert.equal(validateQrToken('not-a-token','entry'),false);
  assert.equal(validateQrToken(issueQrToken('exit'),'entry'),false);
});
test('QR token zaman sınırında geçersiz olur',()=>{
  const now=Date.UTC(2026,10,8,12);
  const token=issueQrToken('entry',now);
  assert.equal(validateQrToken(token,'entry',now+60000),false);
});
test('Çıkış kodu boşlukları kırpılır',()=>{
  const code='ABCD-1234-EF56-7890';
  assert.equal(receiptHash(' '+code+' '),receiptHash(code));
});
test('CSV tehlikeli baştaki boşluk ve formül karakterlerini kaçırır',()=>{
  assert.equal(csvCell(' =1+1'),'"\' =1+1"');
  assert.equal(csvCell('+CMD'),'"\'+CMD"');
});
test('Arşiv işlemi bilinmeyen eylemi reddeder',()=>{
  assert.throws(()=>validateArchiveTransition({exit_at:'2026-11-29 10:30:00',archived_at:null},'delete'),e=>e.status===400);
});

test('Geçerli tarih aralığı aynen döndürülür',()=>{
  assert.deepEqual(validateDateRange({from:'2026-12-01',to:'2026-12-28'}),{from:'2026-12-01',to:'2026-12-28'});
});
test('Ters tarih aralığı reddedilir',()=>{
  assert.throws(()=>validateDateRange({from:'2026-12-29',to:'2026-12-28'}),e=>e.status===400);
});
test('Gerçek olmayan takvim tarihleri reddedilir',()=>{
  assert.throws(()=>validateDateRange({from:'2026-02-30',to:'2026-03-01'}),e=>e.status===400);
});
test('Tarih biçimi geçersiz olduğunda hata döner',()=>{
  assert.throws(()=>validateDateRange({from:'28/12/2026',to:'2026-12-28'}),e=>e.status===400);
});
test('Zorunlu rapor tarihleri boş bırakılamaz',()=>{
  assert.throws(()=>validateDateRange({from:'2026-12-01'},true),e=>e.status===400);
});
test('İsteğe bağlı tarih aralığı boş olabilir',()=>{
  assert.deepEqual(validateDateRange({}),{from:'',to:''});
});

import { allowedDashboardTabs, resolveDashboardTab, routeForTab } from '../web/src/routes.js';
test('Güvenlik görevlisi yalnızca ortak menülere erişebilir',()=>{
  assert.deepEqual(allowedDashboardTabs('guard'),['overview','visits','entry','qr','reports']);
});
test('Yönetici arşiv, denetim ve personel menülerine erişebilir',()=>{
  assert.deepEqual(allowedDashboardTabs('admin'),['overview','visits','entry','qr','reports','archive','audit','staff']);
});
for(const restricted of ['/archive','/audit','/staff','/admin','/arsiv','/islem-gecmisi','/personel','/personel-yonetimi']){
  test('Güvenlik görevlisi kısıtlı rotaya doğrudan giremez: '+restricted,()=>{
    assert.equal(resolveDashboardTab(restricted,'guard'),'overview');
  });
}
test('Bilinmeyen rota güvenli varsayılan ekrana döner',()=>{
  assert.equal(resolveDashboardTab('/unknown','admin'),'overview');
});
test('Yönetici doğrudan arşiv, denetim ve personel rotalarına girebilir',()=>{
  assert.equal(resolveDashboardTab('/archive','admin'),'archive');
  assert.equal(resolveDashboardTab('/audit','admin'),'audit');
  assert.equal(resolveDashboardTab('/staff','admin'),'staff');
});
test('Genel bakış kök URL kullanır; diğer menüler kendi rotalarını kullanır',()=>{
  assert.equal(routeForTab('overview'),'/');
  assert.equal(routeForTab('visits'),'/visits');
});

test('Yalnızca admin rolü yönetici API erişimine sahiptir',()=>{
  assert.equal(hasAdminAccess({role:'admin'}),true);
  assert.equal(hasAdminAccess({role:'guard'}),false);
  assert.equal(hasAdminAccess(null),false);
});
test('Son aktif yönetici pasifleştirilemez veya güvenlik rolüne düşürülemez',()=>{
  assert.equal(canChangeStaffAccess({targetRole:'admin',targetActive:1,nextRole:'admin',nextActive:false,activeAdminCount:1}),false);
  assert.equal(canChangeStaffAccess({targetRole:'admin',targetActive:1,nextRole:'guard',nextActive:true,activeAdminCount:1}),false);
});
test('Birden fazla aktif yönetici varsa hesap rolü değiştirilebilir',()=>{
  assert.equal(canChangeStaffAccess({targetRole:'admin',targetActive:1,nextRole:'guard',nextActive:true,activeAdminCount:2}),true);
});
test('Güvenlik görevlisi hesabının kapatılması son admin kuralını etkilemez',()=>{
  assert.equal(canChangeStaffAccess({targetRole:'guard',targetActive:1,nextRole:'guard',nextActive:false,activeAdminCount:1}),true);
});

test('2026 takviminde 01. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-01-01',to:'2026-01-01'}),{from:'2026-01-01',to:'2026-01-01'});});
test('2026 takviminde 02. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-02-01',to:'2026-02-01'}),{from:'2026-02-01',to:'2026-02-01'});});
test('2026 takviminde 03. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-03-01',to:'2026-03-01'}),{from:'2026-03-01',to:'2026-03-01'});});
test('2026 takviminde 04. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-04-01',to:'2026-04-01'}),{from:'2026-04-01',to:'2026-04-01'});});
test('2026 takviminde 05. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-05-01',to:'2026-05-01'}),{from:'2026-05-01',to:'2026-05-01'});});
test('2026 takviminde 06. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-06-01',to:'2026-06-01'}),{from:'2026-06-01',to:'2026-06-01'});});
test('2026 takviminde 07. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-07-01',to:'2026-07-01'}),{from:'2026-07-01',to:'2026-07-01'});});
test('2026 takviminde 08. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-08-01',to:'2026-08-01'}),{from:'2026-08-01',to:'2026-08-01'});});
test('2026 takviminde 09. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-09-01',to:'2026-09-01'}),{from:'2026-09-01',to:'2026-09-01'});});
test('2026 takviminde 10. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-10-01',to:'2026-10-01'}),{from:'2026-10-01',to:'2026-10-01'});});
test('2026 takviminde 11. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-11-01',to:'2026-11-01'}),{from:'2026-11-01',to:'2026-11-01'});});
test('2026 takviminde 12. ayının geçerli ilk günü kabul edilir',()=>{assert.deepEqual(validateDateRange({from:'2026-12-01',to:'2026-12-01'}),{from:'2026-12-01',to:'2026-12-01'});});
test('Geçersiz tarih girdisi reddedilir 1',()=>{assert.throws(()=>validateDateRange({from:"2026-00-10",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 2',()=>{assert.throws(()=>validateDateRange({from:"2026-13-10",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 3',()=>{assert.throws(()=>validateDateRange({from:"2026-01-00",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 4',()=>{assert.throws(()=>validateDateRange({from:"2026-04-31",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 5',()=>{assert.throws(()=>validateDateRange({from:"2026-06-31",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 6',()=>{assert.throws(()=>validateDateRange({from:"2026-09-31",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 7',()=>{assert.throws(()=>validateDateRange({from:"2026-11-31",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 8',()=>{assert.throws(()=>validateDateRange({from:"2026-02-29",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 9',()=>{assert.throws(()=>validateDateRange({from:"2026-02-30",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 10',()=>{assert.throws(()=>validateDateRange({from:"2026-12-32",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 11',()=>{assert.throws(()=>validateDateRange({from:"26-12-28",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz tarih girdisi reddedilir 12',()=>{assert.throws(()=>validateDateRange({from:"2026/12/28",to:'2026-12-28'}),e=>e.status===400);});
test('Geçersiz telefon girdisi reddedilir 1',()=>{assert.throws(()=>normalizePhone("abcdefghij"),e=>e.status===400);});
test('Geçersiz telefon girdisi reddedilir 2',()=>{assert.throws(()=>normalizePhone("0532ABC1234567"),e=>e.status===400);});
test('Geçersiz telefon girdisi reddedilir 3',()=>{assert.throws(()=>normalizePhone("123456789"),e=>e.status===400);});
test('Geçersiz telefon girdisi reddedilir 4',()=>{assert.throws(()=>normalizePhone("+90-ABC"),e=>e.status===400);});
test('Geçersiz telefon girdisi reddedilir 5',()=>{assert.throws(()=>normalizePhone(""),e=>e.status===400);});
test('Geçersiz telefon girdisi reddedilir 6',()=>{assert.throws(()=>normalizePhone("+90 532 123 45 6X"),e=>e.status===400);});
test('Geçersiz telefon girdisi reddedilir 7',()=>{assert.throws(()=>normalizePhone("0532/123/4567"),e=>e.status===400);});
test('Geçersiz telefon girdisi reddedilir 8',()=>{assert.throws(()=>normalizePhone("05 32"),e=>e.status===400);});
test('Geçerli telefon biçimi normalize edilir 1',()=>{assert.equal(normalizePhone("(0532)123-45-67"),'+905321234567');});
test('Geçerli telefon biçimi normalize edilir 2',()=>{assert.equal(normalizePhone("+90 532 123 45 67"),'+905321234567');});
test('Geçerli telefon biçimi normalize edilir 3',()=>{assert.equal(normalizePhone("0090 532 123 45 67"),'+905321234567');});
test('Geçerli telefon biçimi normalize edilir 4',()=>{assert.equal(normalizePhone("5321234567"),'+905321234567');});
test('QR giriş tokenı çıkış amacıyla kullanılamaz',()=>{const t=issueQrToken('entry');assert.equal(validateQrToken(t,'exit'),false);});
test('QR çıkış tokenı giriş amacıyla kullanılamaz',()=>{const t=issueQrToken('exit');assert.equal(validateQrToken(t,'entry'),false);});
test('QR tokenı değiştirilirse imza doğrulaması başarısız olur',()=>{const t=issueQrToken('entry');assert.equal(validateQrToken(t+'x','entry'),false);});
test('QR tokenı boş olmayan fakat aşırı uzunsa reddedilir',()=>{assert.equal(validateQrToken('x'.repeat(601),'entry'),false);});
test('Aktif ziyaretçi arşiv geçişi için reddedilir',()=>{assert.throws(()=>validateArchiveTransition({exit_at:null,archived_at:null},'archive'),e=>e.status===409);});
test('Arşivlenmiş kayıt ikinci kez arşivlenemez',()=>{assert.throws(()=>validateArchiveTransition({exit_at:'2026-12-01 10:00:00',archived_at:'2026-12-02 10:00:00'},'archive'),e=>e.status===409);});
test('Arşivde olmayan kayıt geri yüklenemez',()=>{assert.throws(()=>validateArchiveTransition({exit_at:'2026-12-01 10:00:00',archived_at:null},'restore'),e=>e.status===409);});
test('CSV eşittir işaretiyle başlayan formülü güvenli hale getirir',()=>{assert.equal(csvCell('=SUM(A1:A2)'),"\"'=SUM(A1:A2)\"");});
test('CSV artı işaretiyle başlayan formülü güvenli hale getirir',()=>{assert.equal(csvCell('+1+1'),"\"'+1+1\"");});
test('CSV eksi işaretiyle başlayan formülü güvenli hale getirir',()=>{assert.equal(csvCell('-1+1'),"\"'-1+1\"");});
test('CSV at işaretiyle başlayan formülü güvenli hale getirir',()=>{assert.equal(csvCell('@SUM(A1)'),"\"'@SUM(A1)\"");});
