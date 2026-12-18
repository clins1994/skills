// Ardia browse script. The launcher supplies only a station code and a JST window.
const {code, day, hour, first, end} = request
const origin = 'https://share.timescar.jp'
const path = '/view/station/stationMap.jsp'
return await withTab(origin + path + '?scd=' + code, async p => {
  const result = await p.evaluate(async ({day, hour, first, end, origin, path}) => {
    if (location.origin !== origin || location.pathname !== path)
      return {error: 'Check Times Car sign-in in Ardia'}
    const pause = () => new Promise(resolve => setTimeout(resolve, 350))
    const date = document.querySelector('#dateSpace')
    const time = document.querySelector('#hourSpace')
    const search = document.querySelector('img[onclick="searchTargetTimetable()"]')
    if (!date || !time || !search) return {error: 'Timetable controls unavailable'}
    for (let i=0; i<25 && !document.querySelector('table.time'); i++) await pause()
    date.value = day + ' 00:00:00.0'
    time.value = String(hour)
    if (!date.value || !time.value) return {error: 'Date or hour outside search range'}
    const stamp = day.replaceAll('-', '') + String(hour).padStart(2,'0') + '00'
    const ready = () => {
      const a = document.querySelector('.carname a[href]')
      return a && new URL(a.href).searchParams.get('sdate') === stamp
    }
    if (!ready()) search.click()
    for (let i=0; i<35 && !ready(); i++) await pause()
    if (!ready()) return {error: 'Requested timetable did not load'}
    const stations = []
    let station
    for (const el of document.querySelectorAll('h4.nomargin4,div.tableon,div.tableoff')) {
      if (el.matches('h4')) {
        station = {code: el.querySelector('a')?.dataset.scd, name: el.textContent.trim(), cars: []}
        stations.push(station)
        continue
      }
      const car = el.querySelector('.carname a[data-scd]')
      const link = el.querySelector('.carname a[href]')
      const rows = el.querySelector('table.time')?.rows
      const slots = rows?.[2]?.cells
      if (!station?.code || car?.dataset.scd !== station.code || !link ||
          new URL(link.href).searchParams.get('sdate') !== stamp || slots?.length !== 48)
        return {error:'Incomplete or stale timetable'}
      for (let i=first; i<end; i++) {
        const h = Math.floor(i/4)
        if (rows[1].cells[h]?.textContent.trim() !== String((hour+h)%24).padStart(2,'0')+':00' ||
            !slots[i].matches(':is(.timelinedot,.timelinespace):is(.vacant,.full,.impossible,.accident,.already)'))
          return {error:'Unexpected timetable format '+i+' '+rows[1].cells[h]?.textContent.trim()+' '+slots[i].className}
      }
      const mask = Array.from(slots).slice(first,end).map(td=>td.classList.contains('vacant')?'1':'0').join('')
      station.cars.push({name:car.textContent.trim(), mask})
    }
    return stations
  }, {day,hour,first,end,origin,path})
  return JSON.stringify(result)
})
