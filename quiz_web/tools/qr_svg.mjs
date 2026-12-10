import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),qrcode=require('./vendor/qrcode-generator.cjs');
export function qrSvg(text){if(typeof text!=='string'||text.length>700)throw Error('Invalid QR payload');const qr=qrcode(0,'M');qr.addData(text,'Byte');qr.make();return qr.createSvgTag({cellSize:4,margin:16,scalable:true});}
