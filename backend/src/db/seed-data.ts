/**
 * Starting taxonomy from the CareLux master spec (Part 17).
 * NOT clinically reviewed. `homeVisit` marks whether a specialty is plausible for a home visit
 * (procedural / facility-based specialties are false). A qualified medical team must review
 * this list, and the keywords below, before launch.
 */
export const SPECIALTY_GROUPS: Record<string, [name: string, homeVisit: boolean][]> = {
  'General & Primary Care': [['General Physician', true], ['Family Physician', true], ['Internal Medicine Specialist', true], ['Preventive Medicine Specialist', true]],
  'Heart & Blood Circulation': [['Cardiologist', true], ['Interventional Cardiologist', false], ['Cardiac Electrophysiologist', false], ['Vascular Medicine Specialist', true]],
  'Brain, Nerves & Spine': [['Neurologist', true], ['Stroke Specialist / Vascular Neurologist', false], ['Neurosurgeon', false], ['Pediatric Neurologist', true], ['Neurophysiologist', false]],
  'Digestive System & Liver': [['Gastroenterologist', true], ['Hepatologist', true], ['Colorectal Surgeon', false], ['General Surgeon', false]],
  'Lungs & Respiratory': [['Pulmonologist', true], ['Pediatric Pulmonologist', true], ['Sleep Medicine Specialist', false]],
  'Kidneys & Urinary': [['Nephrologist', true], ['Urologist', false], ['Pediatric Nephrologist', true], ['Urologic Surgeon', false]],
  'Hormones, Diabetes & Metabolism': [['Endocrinologist', true], ['Diabetologist', true], ['Pediatric Endocrinologist', true], ['Obesity Medicine Specialist', true]],
  'Bones, Joints & Muscles': [['Orthopedic Surgeon', false], ['Rheumatologist', true], ['Sports Medicine Physician', false], ['Physical Medicine & Rehabilitation Specialist', true], ['Pain Medicine Specialist', false]],
  'Skin, Hair & Nails': [['Dermatologist', true], ['Pediatric Dermatologist', true], ['Dermatologic Surgeon', false]],
  'Eyes, Ears, Nose & Throat': [['Ophthalmologist', false], ['Optometrist', false], ['ENT Specialist', false], ['Head & Neck Surgeon', false]],
  'Teeth, Mouth & Jaw': [['Dentist', false], ['Orthodontist', false], ['Periodontist', false], ['Endodontist', false], ['Oral & Maxillofacial Surgeon', false]],
  "Women's Health & Pregnancy": [['Gynecologist', true], ['Obstetrician', true], ['OB-GYN', true], ['Reproductive Medicine / Fertility Specialist', false], ['Maternal-Fetal Medicine Specialist', false], ['Breast Specialist', false]],
  'Children & Newborns': [['Pediatrician', true], ['Neonatologist', false], ['Pediatric Cardiologist', false], ['Pediatric Gastroenterologist', true], ['Pediatric Surgeon', false], ['Developmental Pediatrician', true]],
  'Blood, Cancer & Immune System': [['Hematologist', true], ['Medical Oncologist', false], ['Radiation Oncologist', false], ['Surgical Oncologist', false], ['Immunologist', true], ['Allergy Specialist', true]],
  Infections: [['Infectious Disease Specialist', true], ['Pediatric Infectious Disease Specialist', true]],
  'Mental & Behavioral Health': [['Psychiatrist', true], ['Child & Adolescent Psychiatrist', true], ['Addiction Medicine Specialist', false], ['Clinical Psychologist', true], ['Counseling Psychologist / Therapist', true]],
  'Surgery, Emergency & Critical Care': [['Cardiothoracic Surgeon', false], ['Vascular Surgeon', false], ['Plastic & Reconstructive Surgeon', false], ['Trauma Surgeon', false], ['Emergency Medicine Specialist', false], ['Anesthesiologist', false], ['Intensivist / Critical Care Specialist', false]],
  'Rehabilitation & Supportive Care': [['Rehabilitation Medicine Specialist', true], ['Palliative Care Specialist', true], ['Geriatrician', true], ['Wound Care Specialist', true], ['Occupational Medicine Specialist', false], ['Clinical Nutrition Physician', true], ['Medical Geneticist', false]],
  'Other Specialties': [['Radiologist', false], ['Nuclear Medicine Physician', false], ['Pathologist', false], ['Laboratory Medicine Specialist', false], ['Public Health Physician', false], ['Forensic Medicine Specialist', false]],
};

export interface ProblemSeed {
  name: string;
  specialty?: string;
  keywords: string[];
  emergency?: boolean;
  message?: string;
}

const EMERGENCY = 'These symptoms can be life-threatening. Call 112 (or 108 for an ambulance) now or go to the nearest hospital emergency department. Do not wait for a home visit.';

export const PROBLEMS: ProblemSeed[] = [
  // Emergencies are checked first and always win. Includes common Hinglish phrasing.
  { name: 'Possible heart emergency', emergency: true, message: EMERGENCY, keywords: ['chest pain', 'heart attack', 'chest tightness', 'seene mein dard', 'seene me dard', 'सीने में दर्द'] },
  { name: 'Severe breathing difficulty', emergency: true, message: EMERGENCY, keywords: ['cant breathe', "can't breathe", 'cannot breathe', 'difficulty breathing', 'trouble breathing', 'not breathing', 'gasping', 'saans nahi', 'saans lene mein takleef', 'सांस'] },
  { name: 'Possible stroke', emergency: true, message: EMERGENCY, keywords: ['stroke', 'face drooping', 'slurred speech', 'one side weak', 'sudden weakness', 'paralysis', 'lakwa', 'लकवा'] },
  { name: 'Unconscious or fainting', emergency: true, message: EMERGENCY, keywords: ['unconscious', 'not responding', 'passed out', 'fainted', 'behosh', 'बेहोश'] },
  { name: 'Severe bleeding or injury', emergency: true, message: EMERGENCY, keywords: ['heavy bleeding', 'bleeding wont stop', "bleeding won't stop", 'bleeding a lot', 'severe burn', 'head injury', 'khoon bahut', 'snake bite'] },
  { name: 'Seizure', emergency: true, message: EMERGENCY, keywords: ['seizure', 'convulsion', 'fits', 'daura'] },
  { name: 'Severe allergic reaction or poisoning', emergency: true, message: EMERGENCY, keywords: ['severe allergic', 'anaphylaxis', 'swelling of face', 'swollen throat', 'overdose', 'poison', 'choking'] },
  {
    name: 'Self-harm risk', emergency: true,
    message: 'You are not alone, and help is available right now. Please call 112 for emergency help, or the Tele-MANAS mental health helpline at 14416. If you can, reach out to someone near you.',
    keywords: ['suicide', 'suicidal', 'kill myself', 'end my life', 'want to die', 'hurt myself'],
  },
  // Routing aids
  { name: 'Fever, cold or cough', specialty: 'General Physician', keywords: ['fever', 'bukhar', 'cold', 'cough', 'khansi', 'sore throat', 'flu', 'body ache', 'weakness', 'headache'] },
  { name: 'Stomach upset', specialty: 'General Physician', keywords: ['loose motion', 'diarrhea', 'diarrhoea', 'vomiting', 'stomach pain', 'pet dard', 'acidity', 'gas'] },
  { name: 'Heart or blood pressure care', specialty: 'Cardiologist', keywords: ['blood pressure', 'bp high', 'palpitation', 'heart', 'irregular heartbeat'] },
  { name: 'Diabetes or thyroid', specialty: 'Endocrinologist', keywords: ['diabetes', 'sugar', 'thyroid', 'hormone'] },
  { name: 'Breathing or lung condition', specialty: 'Pulmonologist', keywords: ['asthma', 'wheezing', 'copd', 'chronic cough'] },
  { name: 'Skin problem', specialty: 'Dermatologist', keywords: ['rash', 'itching', 'acne', 'eczema', 'skin allergy', 'fungal', 'hair fall', 'psoriasis'] },
  { name: 'Joint or bone pain', specialty: 'Rheumatologist', keywords: ['joint pain', 'arthritis', 'knee pain', 'back pain', 'gathiya'] },
  { name: 'Nerve or migraine', specialty: 'Neurologist', keywords: ['migraine', 'numbness', 'tingling', 'epilepsy', 'parkinson', 'tremor'] },
  { name: 'Child health', specialty: 'Pediatrician', keywords: ['my child', 'my baby', 'infant', 'toddler', 'newborn', 'bachche', 'baby fever', 'vaccination'] },
  { name: 'Pregnancy or period problems', specialty: 'OB-GYN', keywords: ['pregnant', 'pregnancy', 'period', 'periods', 'pcos', 'menopause', 'antenatal'] },
  { name: 'Mental wellbeing', specialty: 'Psychiatrist', keywords: ['anxiety', 'depression', 'panic', 'stress', 'cant sleep', "can't sleep", 'insomnia', 'low mood'] },
  { name: 'Kidney or urinary', specialty: 'Nephrologist', keywords: ['kidney', 'creatinine', 'swelling in legs'] },
  { name: 'Elderly care', specialty: 'Geriatrician', keywords: ['elderly', 'old age', 'my father', 'my mother', 'bedridden', 'dementia'] },
  { name: 'Wound care', specialty: 'Wound Care Specialist', keywords: ['wound', 'diabetic foot', 'bed sore', 'pressure sore', 'dressing'] },
  { name: 'Infection that is not improving', specialty: 'Infectious Disease Specialist', keywords: ['typhoid', 'dengue', 'malaria', 'tuberculosis', 'persistent fever'] },
];
