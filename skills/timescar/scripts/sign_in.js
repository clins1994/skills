// Evaluated in an isolated world. The caller provides values through stdin only.
(() => {
  if (window !== top) return 'unknown'
  const page = location.origin + location.pathname
  if (page === 'https://share.timescar.jp/view/member/mypage.jsp' &&
      document.body.innerText.includes('ログアウト')) return 'signed-in'
  if (page !== 'https://api.timesclub.jp/view/pc/tpLogin.jsp') return 'unknown'
  const fields = ['cardNo1','cardNo2','tpPassword','doLoginForTp','omitCardNo']
    .map(id => document.getElementById(id))
  const [, , password, submit, remember] = fields
  const form = password?.form
  if (!form || form.method !== 'post' || form.action.split('?')[0] !== page ||
      fields.some(el => !el || el.form !== form || el.disabled) ||
      password.type !== 'password' || submit.type !== 'image' ||
      submit.hasAttribute('formaction') || submit.hasAttribute('formmethod')) return 'unknown'
  const values = null // credentials
  if (!values) return 'login'
  if (remember.checked) remember.click()
  for (let i = 0; i < 3; i++) {
    fields[i].focus()
    fields[i].value = values[i]
    for (const type of ['input','change','blur'])
      fields[i].dispatchEvent(new Event(type, {bubbles:true}))
  }
  if (remember.checked || values.some((v,i) => fields[i].value !== v)) return 'unknown'
  submit.click()
  return 'submitted'
})()
