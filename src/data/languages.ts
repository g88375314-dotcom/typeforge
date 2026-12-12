import { SENTENCES, QUOTES } from './corpus.ts';
import { WORDS } from './words.ts';

export interface Language {
  id: string; name: string; native: string;
  script: 'latin' | 'arabic' | 'devanagari';
  dir: 'ltr' | 'rtl';
  words: string[]; sentences: string[];
  /** Keyboard layout id that fits this language best ('detected' = read from the browser). */
  layout?: string;
  note?: string;
}
const w = (s: string) => s.split(/\s+/).filter(Boolean);

/** Starter packs: enough vocabulary and sentences to practise. Stage 7 (Claude) can write unlimited text in any of these. */
export const LANGUAGES: Language[] = [
  { id: 'en', name: 'English', native: 'English', script: 'latin', dir: 'ltr', words: WORDS, sentences: [...SENTENCES, ...QUOTES] },
  { id: 'rur', name: 'Roman Urdu', native: 'Roman Urdu', script: 'latin', dir: 'ltr', note: 'Urdu written with English letters; use a normal English keyboard.',
    words: w('main tum hum woh yeh kya kaise kahan kab kyun aap mera tera uska hamara ghar kitab pani roti chai dost bhai behan ammi abbu school kaam waqt din raat subah shaam aaj kal abhi phir bahut thoda zyada acha bura naya purana bara chota khush udaas pyar zindagi dil dimaag sabr himmat mehnat kamyabi sawal jawab sach jhoot madad shukriya maaf salam khuda insaan shehar gaon sarak bazaar paisa kharidna bechna parhna likhna sunna bolna chalna daudna sona jagna khana peena hasna rona'),
    sentences: ['Aaj mausam bahut acha hai, chalo bahar chalte hain.', 'Mehnat karne walon ki kabhi haar nahi hoti.', 'Mujhe subah ki chai bahut pasand hai.', 'Kal main apne dost ke ghar gaya tha.', 'Waqt ki qadar karo, yeh dobara wapas nahi aata.', 'Ilm hasil karna har insaan ka haq hai.', 'Hum sab ko milkar kaam karna chahiye.', 'Dukaan par bohat bheed thi, isliye hum jaldi wapas aa gaye.', 'Barish ke baad hawa mein mitti ki khushboo phail gayi.', 'Sabr ka phal hamesha meetha hota hai.', 'Usne mujhe ek purani kitab tohfe mein di.', 'Typing seekhne ke liye roz thori der mashq karna zaroori hai.'] },
  { id: 'ur', name: 'Urdu', native: 'اردو', script: 'arabic', dir: 'rtl', layout: 'detected', note: 'Switch your ChromeOS keyboard to Urdu first (Settings, Keyboard and inputs).',
    words: w('میں تم ہم وہ یہ کیا کیسے کہاں کب کیوں آپ میرا تیرا ہمارا گھر کتاب پانی روٹی چائے دوست بھائی بہن امی ابو اسکول کام وقت دن رات صبح شام آج کل اب پھر بہت تھوڑا زیادہ اچھا برا نیا پرانا بڑا چھوٹا خوش اداس پیار زندگی دل محنت کامیابی سوال جواب سچ مدد شکریہ سلام شہر گاؤں بازار پیسہ پڑھنا لکھنا سننا بولنا چلنا سونا کھانا'),
    sentences: ['آج موسم بہت اچھا ہے، چلو باہر چلتے ہیں۔', 'محنت کرنے والوں کی کبھی ہار نہیں ہوتی۔', 'مجھے صبح کی چائے بہت پسند ہے۔', 'وقت کی قدر کرو، یہ دوبارہ واپس نہیں آتا۔', 'علم حاصل کرنا ہر انسان کا حق ہے۔', 'ہم سب کو مل کر کام کرنا چاہیے۔', 'بارش کے بعد ہوا میں مٹی کی خوشبو پھیل گئی۔', 'صبر کا پھل ہمیشہ میٹھا ہوتا ہے۔', 'اس نے مجھے ایک پرانی کتاب تحفے میں دی۔', 'ٹائپنگ سیکھنے کے لیے روز تھوڑی دیر مشق کرنا ضروری ہے۔'] },
  { id: 'ar', name: 'Arabic', native: 'العربية', script: 'arabic', dir: 'rtl', layout: 'arabic', note: 'Switch your ChromeOS keyboard to Arabic first (Settings, Keyboard and inputs).',
    words: w('في من على إلى هذا هذه ذلك التي الذي كان قال كل بعد قبل بين مع عن أن لا نعم بيت كتاب ماء خبز شاي صديق أخ أخت أم أب مدرسة عمل وقت يوم ليل صباح مساء اليوم غدا الآن كثير قليل جديد قديم كبير صغير سعيد حزين حب حياة قلب علم نجاح سؤال جواب صدق مساعدة شكرا سلام مدينة قرية سوق مال'),
    sentences: ['الطقس جميل اليوم، هيا نخرج إلى الحديقة.', 'من جد وجد ومن زرع حصد.', 'أحب أن أشرب الشاي في الصباح.', 'العلم نور والجهل ظلام.', 'الوقت من ذهب فلا تضيعه.', 'نحن نتعلم الكتابة بالتدريب كل يوم.', 'ذهبت إلى السوق مع صديقي أمس.', 'الصبر مفتاح الفرج.'] },
  { id: 'hi', name: 'Hindi', native: 'हिन्दी', script: 'devanagari', dir: 'ltr', layout: 'detected', note: 'Switch your ChromeOS keyboard to Hindi (InScript) first.',
    words: w('मैं तुम हम वह यह क्या कैसे कहाँ कब क्यों आप मेरा घर किताब पानी रोटी चाय दोस्त भाई बहन माँ पिता स्कूल काम समय दिन रात सुबह शाम आज कल अब फिर बहुत कम ज्यादा अच्छा बुरा नया पुराना लंबा छोटा खुश उदास प्यार जिंदगी दिल मेहनत सफलता सवाल जवाब सच मदद धन्यवाद नमस्ते शहर गाँव बाजार पैसा'),
    sentences: ['आज मौसम बहुत अच्छा है, चलो बाहर चलते हैं।', 'मेहनत करने वालों की कभी हार नहीं होती।', 'मुझे सुबह की चाय बहुत पसंद है।', 'समय की कद्र करो, यह दोबारा वापस नहीं आता।', 'ज्ञान सबसे कीमती धन है।', 'हम सबको मिलकर काम करना चाहिए।', 'बारिश के बाद हवा में मिट्टी की खुशबू फैल गई।', 'सब्र का फल हमेशा मीठा होता है।'] },
  { id: 'es', name: 'Spanish', native: 'Español', script: 'latin', dir: 'ltr', layout: 'es',
    words: w('el la de que y en un una es por con para como pero más este ese casa libro agua pan amigo familia trabajo tiempo día noche mañana tarde hoy ahora siempre nunca mucho poco bueno malo nuevo viejo grande pequeño feliz triste amor vida corazón ciudad escuela comer beber hablar escribir leer caminar dormir aprender'),
    sentences: ['Hoy hace muy buen tiempo, vamos a caminar por el parque.', 'Quien madruga, Dios le ayuda.', 'Me gusta tomar café por la mañana con mi familia.', 'El tiempo es oro, así que no lo desperdicies.', 'Aprender a escribir rápido requiere práctica todos los días.', 'Después de la lluvia, el aire huele a tierra mojada.', 'La paciencia es la clave para lograr cualquier meta.', 'Ayer fuimos al mercado y compramos fruta fresca.'] },
  { id: 'fr', name: 'French', native: 'Français', script: 'latin', dir: 'ltr', layout: 'azerty',
    words: w('le la les de des un une et est en que qui dans pour pas sur avec mais plus ce cette maison livre eau pain ami famille travail temps jour nuit matin soir maintenant toujours jamais beaucoup peu bon mauvais nouveau vieux grand petit heureux triste amour vie ville école manger boire parler écrire lire marcher dormir apprendre très où'),
    sentences: ["Il fait très beau aujourd'hui, allons nous promener dans le parc.", "Petit à petit, l'oiseau fait son nid.", "J'aime boire un café le matin avec ma famille.", "Le temps, c'est de l'argent, alors ne le gaspille pas.", "Apprendre à écrire vite demande de la pratique chaque jour.", "Après la pluie, l'air sent la terre mouillée.", "La patience est la clé pour atteindre n'importe quel objectif.", "Hier, nous sommes allés au marché acheter des fruits frais."] },
  { id: 'de', name: 'German', native: 'Deutsch', script: 'latin', dir: 'ltr', layout: 'qwertz',
    words: w('der die das und ist in zu den mit von nicht ein eine auf für aber mehr dieser haus buch wasser brot freund familie arbeit zeit tag nacht morgen abend heute jetzt immer nie viel wenig gut schlecht neu alt groß klein glücklich traurig liebe leben herz stadt schule essen trinken sprechen schreiben lesen gehen schlafen lernen'),
    sentences: ['Heute ist das Wetter sehr schön, lass uns im Park spazieren gehen.', 'Übung macht den Meister.', 'Ich trinke morgens gern einen Kaffee mit meiner Familie.', 'Zeit ist Geld, also verschwende sie nicht.', 'Schnell schreiben zu lernen erfordert jeden Tag Übung.', 'Nach dem Regen riecht die Luft nach nasser Erde.', 'Geduld ist der Schlüssel, um jedes Ziel zu erreichen.', 'Gestern waren wir auf dem Markt und kauften frisches Obst.'] },
];
export const languageById = (id: string): Language => LANGUAGES.find((l) => l.id === id) ?? LANGUAGES[0]!;
