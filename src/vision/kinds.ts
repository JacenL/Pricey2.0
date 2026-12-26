import type { Category } from "@/catalogue/types";

/** The 366 answers of the box model, in its own order (Objects365, with "None" first). The spelling is the model's. Never sort or change this list. */
export const kinds = [
  /* 0 */ "None", "Person", "Sneakers", "Chair", "Other Shoes", "Hat", "Car", "Lamp", "Glasses", "Bottle",
  /* 10 */ "Desk", "Cup", "Street Lights", "Cabinet/shelf", "Handbag/Satchel", "Bracelet", "Plate", "Picture/Frame", "Helmet", "Book",
  /* 20 */ "Gloves", "Storage box", "Boat", "Leather Shoes", "Flower", "Bench", "Potted Plant", "Bowl/Basin", "Flag", "Pillow",
  /* 30 */ "Boots", "Vase", "Microphone", "Necklace", "Ring", "SUV", "Wine Glass", "Belt", "Monitor/TV", "Backpack",
  /* 40 */ "Umbrella", "Traffic Light", "Speaker", "Watch", "Tie", "Trash bin Can", "Slippers", "Bicycle", "Stool", "Barrel/bucket",
  /* 50 */ "Van", "Couch", "Sandals", "Basket", "Drum", "Pen/Pencil", "Bus", "Wild Bird", "High Heels", "Motorcycle",
  /* 60 */ "Guitar", "Carpet", "Cell Phone", "Bread", "Camera", "Canned", "Truck", "Traffic cone", "Cymbal", "Lifesaver",
  /* 70 */ "Towel", "Stuffed Toy", "Candle", "Sailboat", "Laptop", "Awning", "Bed", "Faucet", "Tent", "Horse",
  /* 80 */ "Mirror", "Power outlet", "Sink", "Apple", "Air Conditioner", "Knife", "Hockey Stick", "Paddle", "Pickup Truck", "Fork",
  /* 90 */ "Traffic Sign", "Balloon", "Tripod", "Dog", "Spoon", "Clock", "Pot", "Cow", "Cake", "Dinning Table",
  /* 100 */ "Sheep", "Hanger", "Blackboard/Whiteboard", "Napkin", "Other Fish", "Orange/Tangerine", "Toiletry", "Keyboard", "Tomato", "Lantern",
  /* 110 */ "Machinery Vehicle", "Fan", "Green Vegetables", "Banana", "Baseball Glove", "Airplane", "Mouse", "Train", "Pumpkin", "Soccer",
  /* 120 */ "Skiboard", "Luggage", "Nightstand", "Tea pot", "Telephone", "Trolley", "Head Phone", "Sports Car", "Stop Sign", "Dessert",
  /* 130 */ "Scooter", "Stroller", "Crane", "Remote", "Refrigerator", "Oven", "Lemon", "Duck", "Baseball Bat", "Surveillance Camera",
  /* 140 */ "Cat", "Jug", "Broccoli", "Piano", "Pizza", "Elephant", "Skateboard", "Surfboard", "Gun", "Skating and Skiing shoes",
  /* 150 */ "Gas stove", "Donut", "Bow Tie", "Carrot", "Toilet", "Kite", "Strawberry", "Other Balls", "Shovel", "Pepper",
  /* 160 */ "Computer Box", "Toilet Paper", "Cleaning Products", "Chopsticks", "Microwave", "Pigeon", "Baseball", "Cutting/chopping Board", "Coffee Table", "Side Table",
  /* 170 */ "Scissors", "Marker", "Pie", "Ladder", "Snowboard", "Cookies", "Radiator", "Fire Hydrant", "Basketball", "Zebra",
  /* 180 */ "Grape", "Giraffe", "Potato", "Sausage", "Tricycle", "Violin", "Egg", "Fire Extinguisher", "Candy", "Fire Truck",
  /* 190 */ "Billiards", "Converter", "Bathtub", "Wheelchair", "Golf Club", "Briefcase", "Cucumber", "Cigar/Cigarette", "Paint Brush", "Pear",
  /* 200 */ "Heavy Truck", "Hamburger", "Extractor", "Extension Cord", "Tong", "Tennis Racket", "Folder", "American Football", "earphone", "Mask",
  /* 210 */ "Kettle", "Tennis", "Ship", "Swing", "Coffee Machine", "Slide", "Carriage", "Onion", "Green beans", "Projector",
  /* 220 */ "Frisbee", "Washing Machine/Drying Machine", "Chicken", "Printer", "Watermelon", "Saxophone", "Tissue", "Toothbrush", "Ice cream", "Hot-air balloon",
  /* 230 */ "Cello", "French Fries", "Scale", "Trophy", "Cabbage", "Hot dog", "Blender", "Peach", "Rice", "Wallet/Purse",
  /* 240 */ "Volleyball", "Deer", "Goose", "Tape", "Tablet", "Cosmetics", "Trumpet", "Pineapple", "Golf Ball", "Ambulance",
  /* 250 */ "Parking meter", "Mango", "Key", "Hurdle", "Fishing Rod", "Medal", "Flute", "Brush", "Penguin", "Megaphone",
  /* 260 */ "Corn", "Lettuce", "Garlic", "Swan", "Helicopter", "Green Onion", "Sandwich", "Nuts", "Speed Limit Sign", "Induction Cooker",
  /* 270 */ "Broom", "Trombone", "Plum", "Rickshaw", "Goldfish", "Kiwi fruit", "Router/modem", "Poker Card", "Toaster", "Shrimp",
  /* 280 */ "Sushi", "Cheese", "Notepaper", "Cherry", "Pliers", "CD", "Pasta", "Hammer", "Cue", "Avocado",
  /* 290 */ "Hamimelon", "Flask", "Mushroom", "Screwdriver", "Soap", "Recorder", "Bear", "Eggplant", "Board Eraser", "Coconut",
  /* 300 */ "Tape Measure/Ruler", "Pig", "Showerhead", "Globe", "Chips", "Steak", "Crosswalk Sign", "Stapler", "Camel", "Formula 1",
  /* 310 */ "Pomegranate", "Dishwasher", "Crab", "Hoverboard", "Meat ball", "Rice Cooker", "Tuba", "Calculator", "Papaya", "Antelope",
  /* 320 */ "Parrot", "Seal", "Butterfly", "Dumbbell", "Donkey", "Lion", "Urinal", "Dolphin", "Electric Drill", "Hair Dryer",
  /* 330 */ "Egg tart", "Jellyfish", "Treadmill", "Lighter", "Grapefruit", "Game board", "Mop", "Radish", "Baozi", "Target",
  /* 340 */ "French", "Spring Rolls", "Monkey", "Rabbit", "Pencil Case", "Yak", "Red Cabbage", "Binoculars", "Asparagus", "Barbell",
  /* 350 */ "Scallop", "Noddles", "Comb", "Dumpling", "Oyster", "Table Tennis paddle", "Cosmetics Brush/Eyeliner Pencil", "Chainsaw", "Eraser", "Lobster",
  /* 360 */ "Durian", "Okra", "Lipstick", "Cosmetics Mirror", "Curling", "Table Tennis",
] as const;

type KindName = (typeof kinds)[number];
type Group = Exclude<Category, "other"> | "living" | "paper" | "flat" | "sign" | "surface" | "big" | "fixed";

/** What each kind is to us. To correct one, move its name. A kind that is in no list here is `other`: known, but without a category of its own. */
const groups: Record<Group, KindName[]> = {
  phone: ["Cell Phone"],
  laptop: ["Laptop"],
  tablet: ["Tablet"],
  keyboard: ["Keyboard"],
  headphones: ["Head Phone", "earphone"],
  // The model has no kind for game consoles. They come back as something else, or without a box.
  console: [],
  camera: ["Camera"],
  watch: ["Watch"],
  sneaker: ["Sneakers"],
  car: ["Car", "SUV", "Van", "Pickup Truck", "Sports Car"],
  // Never a box, and a tap gives nothing: people and animals.
  living: [
    "Person", "Wild Bird", "Horse", "Dog", "Cow", "Sheep", "Other Fish", "Duck", "Cat", "Elephant", "Pigeon", "Zebra", "Giraffe", "Chicken", "Deer",
    "Goose", "Penguin", "Swan", "Goldfish", "Shrimp", "Bear", "Pig", "Camel", "Crab", "Antelope", "Parrot", "Seal", "Butterfly", "Donkey", "Lion",
    "Dolphin", "Jellyfish", "Monkey", "Rabbit", "Yak", "Scallop", "Oyster", "Lobster",
  ],
  // Never a box, and a tap gives nothing: loose paper with writing on it.
  paper: ["Notepaper"],
  // A box, but always ask before a picture is sent. The model has no kind for documents, mail or bank cards and answers with one of these:
  // a made-up bank card came back as a traffic sign, 80% sure, and a letter as a book or a flag.
  flat: [
    "Picture/Frame", "Book", "Flag", "Napkin", "Folder", "Tissue", "Wallet/Purse", "Poker Card",
  ],
  // The same, but nobody holds these. On a person they are a sign behind them or a card in their hand, and a tap gives nothing.
  sign: ["None", "Traffic Sign", "Stop Sign", "Speed Limit Sign", "Crosswalk Sign"],
  // A box, but always ask, because a letter or a card on it would be in the picture too. A closer look first checks whether something on it was meant.
  surface: [
    "Desk", "Cabinet/shelf", "Bench", "Stool", "Couch", "Carpet", "Bed", "Dinning Table", "Nightstand", "Coffee Table", "Side Table",
    "Blackboard/Whiteboard",
  ],
  // Things without a category of their own that people ride in or stand in front of. Here too, a closer look checks for something smaller.
  big: [
    "Chair", "Boat", "Monitor/TV", "Bicycle", "Bus", "Motorcycle", "Truck", "Sailboat", "Awning", "Tent", "Mirror", "Air Conditioner", "Sink",
    "Machinery Vehicle", "Airplane", "Train", "Trolley", "Scooter", "Stroller", "Crane", "Refrigerator", "Oven", "Piano", "Gas stove", "Toilet",
    "Radiator", "Tricycle", "Fire Truck", "Billiards", "Bathtub", "Wheelchair", "Heavy Truck", "Extractor", "Ship", "Swing", "Slide", "Carriage",
    "Washing Machine/Drying Machine", "Hot-air balloon", "Ambulance", "Helicopter", "Induction Cooker", "Rickshaw", "Formula 1", "Dishwasher",
    "Urinal", "Treadmill", "Hoverboard",
  ],
  // Smaller things without a category of their own that stay where they are, so nobody holds or wears them.
  fixed: [
    "Street Lights", "Traffic Light", "Fire Hydrant", "Parking meter", "Surveillance Camera", "Power outlet", "Faucet", "Showerhead", "Hurdle",
    "Trash bin Can", "Ladder",
  ],
};

const groupOf: (Group | "other")[] = kinds.map((name) => (Object.keys(groups) as Group[]).find((group) => groups[group].includes(name)) ?? "other");

export const PERSON = kinds.indexOf("Person");
/** Our category, or null when the kind does not say enough to send a picture without asking. */
export function categoryOf(kind: number): Category | null {
  const group = groupOf[kind];
  if (!group || group === "living" || group === "paper" || group === "flat" || group === "sign" || group === "surface") return null;
  return group === "big" || group === "fixed" ? "other" : group;
}
/** Two answers for what may be one thing: the same kind, or both a car. */
export function alike(a: number, b: number): boolean {
  const category = categoryOf(a);
  return a === b || (category !== null && category !== "other" && category === categoryOf(b));
}
/** People, animals and papers: no box, no name, nothing sent. */
export const isNever = (kind: number) => groupOf[kind] === "living" || groupOf[kind] === "paper";
/** Something on it or in front of it may have been meant. */
export const isBig = (kind: number) => groupOf[kind] === "big" || groupOf[kind] === "surface";
/** What other things stand or lie on. */
export const isSurface = (kind: number) => groupOf[kind] === "surface";
/** Something people hold or wear. On a person, an animal or a paper, a tap never goes to anything else. */
export const isPortable = (kind: number) => !isNever(kind) && !isBig(kind) && groupOf[kind] !== "car" && groupOf[kind] !== "sign" && groupOf[kind] !== "fixed";
/** The same, and we know what it is, so it wins over the person who holds it even when their box is smaller. */
export const canBeHeld = (kind: number) => isPortable(kind) && categoryOf(kind) !== null;
