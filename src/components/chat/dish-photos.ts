/**
 * What: One photo for each of the 46 dish names in the contest catalog, with its credit.
 * Why: People choose food by looking. Photos show the kind of dish, not a restaurant's own plate, and
 *      the pages that use them say so. Files are cropped copies in public/dishes from Wikimedia Commons;
 *      share-alike photos keep their licence. tests/components/dish-photos.test.ts checks full coverage.
 * Called by: DishPhoto.tsx, src/app/credits/page.tsx.
 */
export interface DishPhotoInfo { dish: string; slug: string; type: 'veg' | 'egg' | 'nonveg'; file: string; author: string; license: string }

const row = (dish: string, slug: string, type: DishPhotoInfo['type'], file: string, author: string, license: string): DishPhotoInfo => ({ dish, slug, type, file, author, license });

export const DISH_PHOTOS: DishPhotoInfo[] = [
  row('Crab Masala', 'crab-masala', 'nonveg', 'Masala Crab.JPG', 'Deboli Dutta', 'CC BY-SA 4.0'),
  row('Fish Fry', 'fish-fry', 'nonveg', 'Fish Fry - Indian Desi Kitchen (Homemade), Akola - Maharashtra - DSC 0001 01.jpg', 'IndianDesiKitchen', 'CC BY-SA 4.0'),
  row('Prawn Curry', 'prawn-curry', 'nonveg', 'Prawn and okra curry.jpg', 'DreamyFlutura11', 'CC BY-SA 4.0'),
  row('Veg Thali', 'veg-thali', 'veg', 'Vegetarian Thali 4.jpg', 'Ganesh Mohan T', 'CC BY-SA 4.0'),
  row('Grilled Chicken Bowl', 'grilled-chicken-bowl', 'nonveg', 'DSC 7112 A plate of grilled chicken Caesar salad on a table set for dinner with glasses of red wine and soft candlelight in the background.jpg', 'PattayaPatrol', 'CC BY-SA 4.0'),
  row('Millet Khichdi', 'millet-khichdi', 'veg', 'খিচুড়ি (Khichuri)-MA18.jpg', 'Rajeeb Dutta', 'CC BY-SA 4.0'),
  row('Sprouts Chaat', 'sprouts-chaat', 'veg', 'Sprouted Moong Salad.JPG', 'Abhijit Patil', 'CC BY-SA 4.0'),
  row('Paneer Tikka Salad', 'paneer-tikka-salad', 'veg', 'Paneer Tikka Shashlik PK012.jpg', 'PallaviKhale', 'CC BY-SA 4.0'),
  row('Hyderabadi Chicken Biryani', 'hyderabadi-chicken-biryani', 'nonveg', 'Hyderabadi Chicken Biryani.jpg', 'Garrett Ziegler', 'CC BY 2.0'),
  row('Quinoa Salad', 'quinoa-salad', 'veg', 'Quinoa Salad (5045982815).jpg', 'Geoff Peters', 'CC BY 2.0'),
  row('Veg Dum Biryani', 'veg-dum-biryani', 'veg', 'Mixed vegetable biryani (top).JPG', 'Daniele Pugliesi', 'CC BY-SA 3.0'),
  row('Gulab Jamun', 'gulab-jamun', 'veg', 'Two Gulab Jamun in a plate 01.jpg', 'Suyash.dwivedi', 'CC BY-SA 4.0'),
  row('Egg Biryani', 'egg-biryani', 'egg', 'Egg Biryani in a restaurant.jpg', 'Medhi jyoti', 'CC BY-SA 4.0'),
  row('Paneer Biryani', 'paneer-biryani', 'veg', 'Panner Vegetable Hyderabad Biryani.jpg', 'Kasyap', 'CC BY-SA 4.0'),
  row('Mutton Biryani', 'mutton-biryani', 'nonveg', 'Mutton biryani.JPG', 'Bhaskaranaidu', 'CC BY-SA 4.0'),
  row('Rasmalai', 'rasmalai', 'veg', 'Rasa malai.jpg', 'Subhransuphotography', 'CC BY-SA 4.0'),
  row('Mysore Masala Dosa', 'mysore-masala-dosa', 'veg', 'Mysore masala dosa (2912728481).jpg', 'Mike Linksvayer', 'CC0'),
  row('Rava Upma', 'rava-upma', 'veg', 'Upma South India.JPG', 'Intodustin', 'CC BY-SA 4.0'),
  row('Masala Dosa', 'masala-dosa', 'veg', 'Masala Dosa and Vada.jpg', 'Gannu03', 'CC BY-SA 4.0'),
  row('Veg Manchurian', 'veg-manchurian', 'veg', 'Vegetable Manchurian - NUJS - Kolkata 20170806133419.jpg', 'Biswarup Ganguly', 'CC BY 3.0'),
  row('Pav Bhaji', 'pav-bhaji', 'veg', 'Pav Bhaji at Home.JPG', 'Nundhaa', 'CC BY-SA 4.0'),
  row('Bhel Puri', 'bhel-puri', 'veg', 'BHEL PURI PUNE 050.jpg', 'Manoj2095', 'CC BY-SA 4.0'),
  row('Medu Vada', 'medu-vada', 'veg', 'Aesthetic Medu Vadai.jpg', 'Thamizhpparithi Maari', 'CC BY-SA 4.0'),
  row('Lemon Rice', 'lemon-rice', 'veg', 'Picture of Lemon rice dish.JPG', 'Nithyasrm', 'CC BY-SA 4.0'),
  row('Chilli Paneer', 'chilli-paneer', 'veg', 'Paneer Chilli, Bengaluru (2026) 02.jpg', 'Gpkp', 'CC BY-SA 4.0'),
  row('Veg Hakka Noodles', 'veg-hakka-noodles', 'veg', 'Tasty hakka noodles image.jpg', 'SGUae', 'CC BY 4.0'),
  row('Fruit Custard', 'fruit-custard', 'veg', 'Fruit Custard at home.jpg', 'Nive Selvaraju', 'CC BY-SA 4.0'),
  row('Chocolate Brownie', 'chocolate-brownie', 'egg', 'Chocolate brownies without table.jpg', 'see source page', 'CC BY-SA 3.0'),
  row('Chettinad Chicken', 'chettinad-chicken', 'nonveg', 'Chettinad Chicken Fry-Home-AndhraPradesh-005.jpg', 'M N Swarna', 'CC BY-SA 4.0'),
  row('Idli Sambar', 'idli-sambar', 'veg', 'Idli Sambar Food by Ms Ujwala Kasambe DSCN9744 (2).jpg', 'Dr. Raju Kasambe', 'CC BY-SA 4.0'),
  row('Schezwan Fried Rice', 'schezwan-fried-rice', 'veg', 'Schezwan fried rice.jpg', 'Thamizhpparithi Maari', 'CC BY-SA 4.0'),
  row('Vada Pav', 'vada-pav', 'veg', 'Vada pav 01.jpg', 'Marajozkee', 'CC BY-SA 4.0'),
  row('Dabeli', 'dabeli', 'veg', 'Daabeli.JPG', 'Kanikatwl', 'CC BY-SA 4.0'),
  row('Chicken Kathi Roll', 'chicken-kathi-roll', 'nonveg', 'Chicken-kathi-roll-recipe.jpg', 'Vivekpat30', 'CC BY-SA 4.0'),
  row('Kung Pao Chicken', 'kung-pao-chicken', 'nonveg', 'Kung-pao-shanghai.jpg', 'Steven G. Johnson', 'CC BY-SA 3.0'),
  row('Egg Fried Rice', 'egg-fried-rice', 'egg', 'Egg Fried Rice.jpg', 'Gaurav Dhwaj Khadka', 'CC BY-SA 4.0'),
  row('Pani Puri', 'pani-puri', 'veg', 'Pani Puri Food by Ms Ujwala KasambeDSCN1250 (6).jpg', 'Dr. Raju Kasambe', 'CC BY-SA 4.0'),
  row('Peanut Chikki', 'peanut-chikki', 'veg', 'Peanut Chikki.JPG', 'Zeel Patel', 'CC BY-SA 4.0'),
  row('Jeera Rice', 'jeera-rice', 'veg', 'Jeera Rice (only).jpg', 'JVRKPRASAD', 'CC BY-SA 4.0'),
  row('Dal Makhani', 'dal-makhani', 'veg', 'Dal Makhani..JPG', 'Miansari66', 'CC0'),
  row('Paneer Butter Masala', 'paneer-butter-masala', 'veg', 'Paneer Butter Masala 4.jpg', 'Gannu03', 'CC BY-SA 4.0'),
  row('Kadai Paneer', 'kadai-paneer', 'veg', 'Kadai Paneer With Gravy.jpg', 'Monali.mishra', 'CC BY-SA 4.0'),
  row('Chole Bhature', 'chole-bhature', 'veg', 'Chole Bhature 3.jpg', 'Gannu03', 'CC BY-SA 4.0'),
  row('Aloo Paratha', 'aloo-paratha', 'veg', '"Amazing Aloo Paratha and Lovely Lassi".jpg', 'Mahi Tatavarty', 'CC BY-SA 4.0'),
  row('Butter Chicken', 'butter-chicken', 'nonveg', 'Chicken makhani.jpg', 'stu_spivack', 'CC BY-SA 2.0'),
  row('Rogan Josh', 'rogan-josh', 'nonveg', 'Rogan Josh.JPG', 'Miansari66', 'CC0'),
];

const BY_NAME = new Map(DISH_PHOTOS.map((p) => [p.dish.toLowerCase(), p]));
/** "Pav Bhaji (Large)" and "Pav Bhaji" share a photo. */
export const photoFor = (name: string): DishPhotoInfo | undefined => BY_NAME.get(name.replace(/\s*\(.*$/, '').trim().toLowerCase());

export interface MentionedDish { name: string; price: number; photo: DishPhotoInfo }
const NAMES = [...DISH_PHOTOS].sort((a, b) => b.dish.length - a.dish.length).map((p) => p.dish.replace(/ /g, '\\s+')).join('|');

/** Dishes Genie names with a price, in order, at most six. A dish named without one (such as "I couldn't find...") gets no photo. */
export function pricedDishes(text: string): MentionedDish[] {
  const plain = text.replace(/\*\*/g, '');
  const found = new Map<string, MentionedDish>();
  for (const m of plain.matchAll(new RegExp(`(${NAMES})(\\s*\\((?:Large|Combo|Regular|Special|Half|Full)\\))?([^\\n₹]{0,60})₹\\s?([\\d,]+)`, 'gi'))) {
    const name = `${m[1].replace(/\s+/g, ' ')}${m[2] ?? ''}`;
    const photo = photoFor(name);
    const price = Number(m[4].replace(/,/g, ''));
    // The price must belong to this dish, not to another one named in between.
    if (!photo || !price || new RegExp(NAMES, 'i').test(m[3])) continue;
    if (!found.has(name.toLowerCase())) found.set(name.toLowerCase(), { name, price, photo });
  }
  return [...found.values()].slice(0, 6);
}
