const demoAccounts = document.querySelector('[data-lhc-public-demo]');
const signInForm = document.getElementById('kc-form-login');

if (demoAccounts && signInForm && document.body.dataset.pageId === 'login-login') {
  signInForm.before(demoAccounts);
}
