const Q=new URLSearchParams(location.search)
export const names=(Q.get('m')??'earth,road,racer,sparks,station,photometry,fallStar,spaceAurora,shards,meteor,stationFinish').split(',').filter(Boolean)
export const loaded=Promise.all(names.map(name=>import('./'+name+'.js')))
loaded.catch(()=>{})
