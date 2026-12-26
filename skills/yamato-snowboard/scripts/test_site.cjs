'use strict'
const http = require('node:http')

function startMockSite() {
  const state = {
    flow: '', stage: '', pickupSubmitted: false, deliveryAddress: false,
    service: '', serviceStage: 0, resortTrip: '', receiver: false,
    client: false, baggage: '', booked: 0, tamper: false, warnings: false,
    pickupBody: {}, destinationBody: {}, addressFields: {}
  }
  function resetFlow() {
    state.flow = ''
    state.stage = ''
    state.pickupSubmitted = false
    state.deliveryAddress = false
    state.service = ''
    state.serviceStage = 0
    state.resortTrip = ''
    state.receiver = false
    state.client = false
    state.baggage = ''
    state.review = {}
    state.pickupBody = {}
    state.destinationBody = {}
    state.addressFields = {}
  }
  const html = body => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>集荷依頼</title></head><body>${body}</body></html>`
  const pickupDates = ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']
  const useDates = ['2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']
  function dateOptions(values) {
    return values.map(v => {
      const d = v.includes('-') ? v : `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`
      const dt = new Date(d + 'T00:00:00Z')
      const wd = ['日', '月', '火', '水', '木', '金', '土'][dt.getUTCDay()]
      return `<option value="${d.replace(/-/g, '')}">${d.slice(0, 4)}年${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日(${wd})</option>`
    }).join('')
  }
  function timeOptions(values, placeholder) {
    return `<option value="">${placeholder}</option>` + values.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')
  }
  const pickupTimeOptions = [['11700', '指定なし'], ['11800', '13時まで'], ['11900', '14時から16時まで'], ['12000', '16時から18時まで'], ['12100', '17時から18時30分まで']]
  const deliveryTimeOptions = [['20000', '指定なし'], ['20100', '午前中'], ['20300', '14時から16時まで']]
  const returnTimeOptions = [['20000', '指定なし'], ['20100', '午前中'], ['20300', '14時から16時まで']]

  function topPage() {
    return html(`
      <h1>集荷申し込み</h1>
      <a href="/shuka_req/TopAction_doSelect.action?flow=standard">通常の荷物を送る</a>
      <a href="/shuka_req/TopAction_doSelect.action?flow=hotel">宿泊施設に送る</a>
      <a href="/shuka_req/TopAction_doSelect.action?flow=resort">スキー場に送る</a>
    `)
  }
  function selectPage() {
    return html(`
      <h1>${state.flow === 'standard' ? '通常の荷物を送る' : state.flow === 'hotel' ? '宿泊施設に送る' : 'スキー場に送る'}</h1>
      <button id="inquiry" onclick="location='/shuka_req/ClientAction.action?role=pickup'">集荷お伺い先を設定する</button>
      <div id="hidden-edit" style="display:none"><button id="inquiry"></button></div>
    `)
  }
  function addressSearchScript(role) {
    const direct = role === 'delivery' ? 'DeliveryAction_doSearchEnd.action' : 'ClientAction_doSearchEnd.action'
    return `<script>
      function openSearch(){
        const zip = document.getElementById('zipcd').value.replace(/[^0-9]/g,'');
        if (zip === '1000005') {
          const f = document.createElement('iframe');
          f.id = 'addr-frame';
          f.src = '/shuka_req/SearchAddressAction_doInit4.action?role=${role}&zip=' + zip;
          f.style.width='500px'; f.style.height='300px';
          document.body.appendChild(f);
        } else {
          location = '/shuka_req/${direct}?role=${role}&zip=' + zip;
        }
      }
    </script>`
  }
  function addressForm(role) {
    const pickup = role === 'pickup'
    return html(`
      <h1>${pickup ? '集荷お伺い先を設定する' : 'ご依頼主を設定する'}</h1>
      <input type="text" name="lastName" id="inputLastName" placeholder="姓">
      <input type="text" name="firstName" id="inputFirstName" placeholder="名">
      <input type="text" name="lastNameKana" id="inputLastNameKana" placeholder="セイ">
      <input type="text" name="firstNameKana" id="inputFirstNameKana" placeholder="メイ">
      ${pickup ? `<ul>
        <li><input type="radio" name="shukaOukagaiFlg" id="shukaOukagaiFlg_1" value="0"><label for="shukaOukagaiFlg_1">ご自宅</label></li>
        <li><input type="radio" name="shukaOukagaiFlg" id="shukaOukagaiFlg_2" value="1"><label for="shukaOukagaiFlg_2">ご自宅以外</label></li>
      </ul>` : ''}
      <input type="tel" name="zipcd" id="zipcd" placeholder="郵便番号">
      <button type="button" id="addrSearch" onclick="openSearch()">住所検索</button>
      ${addressSearchScript(role)}
    `)
  }
  function addressSearchEnd(role, query) {
    const zip = query.get('zip') || ''
    const townFull = zip === '1000005'
      ? '東京都千代田区丸の内１丁目'
      : '東京都千代田区大手町'
    const address1 = '東京都'
    const address2 = zip === '1000005' ? '千代田区丸の内' : '千代田区大手町'
    const address3 = zip === '1000005' ? '１丁目' : ''
    const pickup = role === 'pickup'
    return html(`
      <h1>${pickup ? '集荷お伺い先を設定する' : 'ご依頼主を設定する'}</h1>
      <form method="post" action="/shuka_req/ClientAction.action?role=${role}&step=save">
        <input type="hidden" name="dispaddress" value="${townFull}">
        <input type="hidden" name="address1" value="${address1}">
        <input type="hidden" name="address2" value="${address2}">
        <input type="hidden" name="address3" value="${address3}">
        <div>${townFull}</div>
        <input type="text" name="banchi" placeholder="番地">
        <input type="text" name="gou" placeholder="号">
        <input type="text" name="address4" placeholder="建物名・部屋番号">
        <input type="tel" name="tel" placeholder="お電話番号">
        ${pickup ? `<input type="text" name="mail" placeholder="メールアドレス">
        <input type="text" name="mailCheck" id="mailCheck" placeholder="確認のため再度入力してください">` : ''}
        <button type="submit" id="submitBtn" name="action:ClientAction_doSaveInput">決定する</button>
      </form>
    `)
  }
  function searchIframe(role, query) {
    const zip = query.get('zip') || ''
    const path = role === 'delivery' ? 'DeliveryAction_doSearchEnd.action' : 'ClientAction_doSearchEnd.action'
    const links = zip === '1000005'
      ? ['１丁目', '２丁目', '３丁目'].map(t => `<a target="_top" href="/shuka_req/${path}?role=${role}&zip=${zip}&choice=${encodeURIComponent(t)}">${t}</a>`).join('<br>')
      : ''
    return html(`<p>〒${zip}</p>${links}`)
  }
  function deliveryForm(flow) {
    const standard = flow === 'standard'
    return html(`
      <h1>お届け先を設定する</h1>
      ${standard ? `<input type="text" name="lastName" placeholder="姓">
      <input type="text" name="firstName" placeholder="名">` : ''}
      <input type="tel" name="zipcd" id="zipcd" placeholder="郵便番号">
      <button type="button" id="addrSearch" onclick="openSearch()">住所検索</button>
      ${standard ? addressSearchScript('delivery') : addressSearchScript('delivery')}
    `)
  }
  function deliverySearchEnd(query) {
    const zip = query.get('zip') || ''
    const address1 = '東京都'
    const address2 = zip === '1000005' ? '千代田区丸の内' : '千代田区大手町'
    const address3 = zip === '1000005' ? '１丁目' : ''
    return html(`
      <h1>お届け先を設定する</h1>
      <form method="post" action="/shuka_req/DeliveryAction.action?step=save">
        <input type="text" name="address1" value="${address1}">
        <input type="text" name="address2" value="${address2}">
        <input type="text" name="address3" value="${address3}" placeholder="丁目・番地">
        <input type="text" name="address4" placeholder="建物名">
        ${state.flow === 'standard' ? `<input type="text" name="companyName"><input type="text" name="divisionName"><input type="tel" name="tel">` : ''}
        <button type="submit" id="DeliveryAction_doSaveInput" name="action:DeliveryAction_doSaveInput">決定する</button>
      </form>
    `)
  }
  function servicePage(kind) {
    if (kind === 'standard') {
      const error = state.serviceStage === 1 ? '<p>正しく入力されていない項目があります。</p>' : ''
      const payoff = state.serviceStage === 1 ? `
        <input type="radio" name="radio_takkyubin_payoff" id="radio_takkyubin_payoff_1" value="1">
        <label for="radio_takkyubin_payoff_1">発払い</label>
        <input type="radio" name="radio_takkyubin_payoff" id="radio_takkyubin_payoff_2" value="2">
        <label for="radio_takkyubin_payoff_2">着払い</label>` : ''
      return html(`
        <h1>ご利用サービスを設定する</h1>${error}
        <form method="post" action="/shuka_req/ServiceAction.action?kind=standard">
          <input type="radio" name="radio_service" id="radio_service_1" value="1" ${state.serviceStage === 1 ? 'checked' : ''}>
          <label for="radio_service_1">宅急便</label>
          <input type="radio" name="radio_service" id="radio_service_2" value="2">
          <label for="radio_service_2">宅急便コンパクト</label>
          ${payoff}
          <button type="submit" id="ServiceAction_doSave" name="action:ServiceAction_doSave">決定する</button>
        </form>
      `)
    }
    return html(`
      <h1>ご利用サービスを設定する</h1>
      <form method="post" action="/shuka_req/ServiceAction.action?kind=resort">
        <input type="radio" name="courceFlag" id="courceFlag_1" value="1">
        <label for="courceFlag_1">片道（発払い）</label>
        <input type="radio" name="courceFlag" id="courceFlag_2" value="2">
        <label for="courceFlag_2">往復（発払い）</label>
        <button type="submit" id="ServiceAction_doSave" name="action:ServiceAction_doSave">決定する</button>
      </form>
    `)
  }
  function mainPage() {
    const flow = state.flow
    const dateSelect = (name, values, placeholder = '日にちを選択してください') =>
      `<select name="${name}" id="${name}">${dateOptions(values)}</select>`
    const pickupSelect = dateSelect('shukaKibouYmd', pickupDates)
    const pickupTime = `<select name="shukaKibouTime" id="shukaKibouTime">${timeOptions(pickupTimeOptions, '時間帯を選択してください')}</select>`
    const invoice = `
      <input type="radio" name="invoiceKbn" id="radio-invoice-1" value="0">
      <label for="radio-invoice-1">送り状のご用意がまだの方</label>
      <input type="radio" name="invoiceKbn" id="radio-invoice-2" value="1">
      <label for="radio-invoice-2">送り状をご用意済みの方</label>`
    const commentAndSave = `
      <textarea name="shukaComment" maxlength="105"></textarea>
      <input type="checkbox" id="agreeCheckBox" value="1">
      <button id="save" type="submit">内容を確認する</button>
      <input type="hidden" name="warningUkagaiFlg" value="${state.warnings ? '1' : '0'}">
      <input type="hidden" name="warningTodokeFlg" value="0">
    `
    const buttons = `
      <button id="inquiry" type="button" onclick="location='/shuka_req/ClientAction.action?role=pickup'">集荷お伺い先を設定する</button>
      <button id="delivery" type="button" onclick="location='/shuka_req/DeliveryAction.action?step=${flow}'">お届け先を設定する</button>
      <button id="service" type="button" onclick="location='/shuka_req/ServiceAction.action?kind=${flow === 'resort' ? 'resort' : 'standard'}'">ご利用サービスを設定する</button>
      <button id="receiver" type="button" onclick="location='/shuka_req/ReceiverAction.action'">現地での受け取りに関する情報を設定する</button>
      <button id="client" type="button" onclick="location='/shuka_req/ClientAction.action?role=client'">ご依頼主を設定する</button>
      <button id="baggage" type="button" onclick="location='/shuka_req/BaggageAction.action'">荷物の内容を設定する</button>
      <button id="baggage" style="display:none"></button>
    `
    if (flow === 'standard') {
      if (!state.service) return html(`<h1>通常の荷物を送る</h1>${buttons}`)
      return html(`
        <h1>通常の荷物を送る</h1>
        ${buttons}
        <form method="post" action="/shuka_req/ShukaConfirmAction.action">
        ${pickupSelect}${pickupTime}
        ${invoice}
        ${state.deliveryAddress ? `${dateSelect('deliveryDate', ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30'])}
        <select name="deliveryTime" id="deliveryTime">${timeOptions(deliveryTimeOptions, '時間帯を選択してください')}</select>` : ''}
        ${commentAndSave}
        </form>
      `)
    }
    if (flow === 'hotel' || flow === 'resort') {
      if (!state.deliveryAddress) return html(`<h1>${flow === 'hotel' ? '宿泊施設に送る' : 'スキー場に送る'}</h1>${buttons}`)
      const hasServiceChoice = flow === 'resort' ? !!state.resortTrip : true
      const returnPart = (flow === 'hotel' || state.resortTrip === 'roundtrip') ? `
        ${dateSelect('fukuroHassoYmd', ['2026-12-29', '2026-12-30', '2027-01-05'])}
        ${dateSelect('fukuroKibouYmd', ['2026-12-30', '2027-01-06'])}
        <select name="fukuroKibouTime" id="fukuroKibouTime">${timeOptions(returnTimeOptions, '時間帯を選択してください')}</select>` : ''
      return html(`
        <h1>${flow === 'hotel' ? '宿泊施設に送る' : 'スキー場に送る'}</h1>
        ${buttons}
        <form method="post" action="/shuka_req/ShukaConfirmAction.action">
        ${dateSelect('shukaShiyobiYmd', useDates)}
        ${hasServiceChoice ? `${pickupSelect}${pickupTime}${invoice}${returnPart}${commentAndSave}` : ''}
        </form>
      `)
    }
    return html('<p>unknown</p>')
  }
  function receiverPage() {
    return html(`
      <h1>現地での受け取りに関する情報</h1>
      <form method="post" action="/shuka_req/ReceiverAction.action">
        <input type="text" name="cstmrLnm" placeholder="姓">
        <input type="text" name="cstmrFnm" placeholder="名">
        <input type="tel" name="tel" placeholder="お電話番号">
        <button type="submit" id="ReceiverAction_doSave" name="action:ReceiverAction_doSave">決定する</button>
      </form>
    `)
  }
  function baggagePage() {
    return html(`
      <h1>荷物の内容を設定する</h1>
      <form method="post" action="/shuka_req/BaggageAction.action">
        <input type="text" name="hinmei1" placeholder="品名を入力してください">
        <button type="submit" id="BaggageAction_doSave" name="action:BaggageAction_doSave">決定する</button>
      </form>
    `)
  }
  function escape(value) {
    return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
  }
  function reviewPage() {
    const title = state.flow === 'standard' ? '通常の荷物を送る' : state.flow === 'hotel' ? '宿泊施設に送る' : 'スキー場に送る'
    const tamper = state.tamper ? '<p>変更されました</p>' : ''
    return html(`
      <h1>${title}</h1>
      <p>内容をご確認のうえ、「この内容で集荷を申し込む」で申し込みを完了してください。</p>
      ${tamper}
      <p>${state.pickupBody.lastName || ''} ${state.pickupBody.firstName || ''} ${state.pickupBody.dispaddress || ''}</p>
      <form method="post" action="/shuka_req/ShukaConfirmAction_doSave.action">
        <input type="hidden" name="token" value="fixture-token">
        ${Object.entries(state.review).map(([key, value]) =>
          `<label>${escape(key)}<input readonly name="${escape(key)}" value="${escape(value)}"></label>`).join('')}
        <button type="submit" id="save" name="action:ShukaConfirmAction_doSave">この内容で集荷を申し込む</button>
      </form>
    `)
  }
  function resultPage() {
    return html(`<h1>集荷依頼</h1><p>集荷依頼を受け付けました。受付番号 000000000000</p>`)
  }
  function send(res, status, body, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', ...headers })
    res.end(body)
  }
  function redirect(res, location) {
    res.writeHead(302, { Location: location })
    res.end()
  }
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    if (process.env.MOCK_LOG) console.error('MOCK', req.method, url.pathname + url.search)
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      const form = new URLSearchParams(body)
      const p = url.pathname
      if (req.method === 'GET') {
        if (p === '/shuka_req/TopAction_doInit.action') {
          resetFlow()
          return send(res, 200, topPage())
        }
        if (p === '/shuka_req/TopAction_doSelect.action') {
          state.flow = url.searchParams.get('flow') || 'standard'
          return send(res, 200, selectPage())
        }
        if (p === '/shuka_req/ClientAction.action') {
          const role = url.searchParams.get('role') || 'pickup'
          if (url.searchParams.get('step') === 'save') return send(res, 200, addressSearchEnd(role, url.searchParams))
          return send(res, 200, addressForm(role))
        }
        if (p === '/shuka_req/SearchAddressAction_doInit4.action') {
          return send(res, 200, searchIframe(url.searchParams.get('role'), url.searchParams))
        }
        if (p === '/shuka_req/ClientAction_doSearchEnd.action' || p === '/shuka_req/DeliveryAction_doSearchEnd.action') {
          const role = url.searchParams.get('role') || 'pickup'
          if (p.includes('Delivery')) return send(res, 200, deliverySearchEnd(url.searchParams))
          return send(res, 200, addressSearchEnd(role, url.searchParams))
        }
        if (p === '/shuka_req/DeliveryAction.action') {
          return send(res, 200, deliveryForm(state.flow))
        }
        if (p === '/shuka_req/ServiceAction.action') {
          return send(res, 200, servicePage(url.searchParams.get('kind') || 'standard'))
        }
        if (p === '/shuka_req/ReceiverAction.action') return send(res, 200, receiverPage())
        if (p === '/shuka_req/BaggageAction.action') return send(res, 200, baggagePage())
        if (p === '/shuka_req/ShukaAction.action') return send(res, 200, mainPage())
        if (p === '/shuka_req/ShukaResult.action') return send(res, 200, resultPage())
      } else if (req.method === 'POST') {
        if (p === '/shuka_req/ClientAction.action') {
          const role = url.searchParams.get('role') || 'pickup'
          if (role === 'pickup') {
            state.pickupSubmitted = true
            state.pickupBody = Object.fromEntries(form.entries())
          } else if (role === 'client') {
            state.client = true
          }
          return redirect(res, '/shuka_req/ShukaAction.action')
        }
        if (p === '/shuka_req/DeliveryAction.action') {
          state.deliveryAddress = true
          state.destinationBody = Object.fromEntries(form.entries())
          return redirect(res, '/shuka_req/ShukaAction.action')
        }
        if (p === '/shuka_req/ServiceAction.action') {
          const kind = url.searchParams.get('kind') || 'standard'
          if (kind === 'resort') {
            state.resortTrip = form.get('courceFlag') === '2' ? 'roundtrip' : 'oneway'
          } else if (!form.get('radio_takkyubin_payoff')) {
            state.serviceStage = 1
            return send(res, 200, servicePage('standard'))
          } else {
            state.service = '宅急便（発払い）'
            state.serviceStage = 2
          }
          return redirect(res, '/shuka_req/ShukaAction.action')
        }
        if (p === '/shuka_req/ReceiverAction.action') {
          state.receiver = true
          return redirect(res, '/shuka_req/ShukaAction.action')
        }
        if (p === '/shuka_req/BaggageAction.action') {
          state.baggage = form.get('hinmei1') || ''
          return redirect(res, '/shuka_req/ShukaAction.action')
        }
        if (p === '/shuka_req/ShukaConfirmAction.action') {
          state.review = { ...Object.fromEntries(form), hinmei1: state.baggage }
          return send(res, 200, reviewPage())
        }
        if (p === '/shuka_req/ShukaConfirmAction_doSave.action') {
          state.booking = Object.fromEntries(form)
          state.booked += 1
          return redirect(res, '/shuka_req/ShukaResult.action')
        }
      }
      send(res, 404, 'not found')
    })
  })
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ server, origin: `http://127.0.0.1:${port}`, state })
    })
  })
}

module.exports = { startMockSite }
