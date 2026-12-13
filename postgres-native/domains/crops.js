// Crop catalogue and crop-level validation. Pure domain module.
export const HOUR = 3_600_000;
const CROP_NAMES = ["Zanahoria","Papa","Maíz","Tomate","Trigo","Lechuga","Cebolla","Pimiento","Calabaza","Sandía","Frutilla","Arveja","Pepino","Berenjena","Ajo","Remolacha","Rábano","Girasol","Uva","Durazno","Manzana","Cereza","Mango","Banana","Ananá"];
const BASE_RATE=0.0005,RATE_STEP=0.00002,GAIN_MIN=1.3,GAIN_MAX=2;
export const CROPS = Object.freeze(CROP_NAMES.map((name,id)=>Object.freeze({
 id,name,hours:6+3*id,reward:120*(id+1),
 price:Math.round(120*(id+1)/(GAIN_MIN+(GAIN_MAX-GAIN_MIN)*id/(CROP_NAMES.length-1))),
 rate:BASE_RATE+RATE_STEP*id
})));
const fail=(message)=>{const e=new Error(message);e.status=400;throw e;};
export function validateCrop(cropId, unlockedLevel=25){
 if(!Number.isInteger(cropId)||cropId<0||cropId>=CROPS.length) fail("Cultivo inválido");
 if(cropId>unlockedLevel) fail(`Desbloqueás ${CROPS[cropId].name} al alcanzar el nivel ${cropId}`);
 return CROPS[cropId];
}
