// Inserts a few fake items so the dashboard/preview can be tried without a feed.
const { upsertListing } = require("../src/feed");
const now = new Date().toISOString();
const base = (o) => ({ status: 1, updatedAt: now, url: `https://shop.example/${o.postTypeSlug}/${o.publicId}`, ...o });

const items = [
  base({ postType: 1, postTypeSlug: "product", publicId: "demo-0001", sellerId: "11", title: "Handmade Ceramic Pour-Over Coffee Set", businessName: "Clay & Co", price: "48", category: "Kitchen", condition: "New", country: "Portugal", city: "Porto", summary: "Dripper, carafe and two cups, glazed by hand. Dishwasher safe, ships in recycled packaging.", imageUrl: "https://picsum.photos/seed/ceramic/900/700" }),
  base({ postType: 1, postTypeSlug: "product", publicId: "demo-0002", sellerId: "12", title: "Vintage Film Camera, Fully Serviced", businessName: "Second Shutter", price: null, category: "Cameras", condition: "Used", country: "Japan", city: "Osaka", summary: "35mm rangefinder with a fast 40mm lens, new light seals and a six-month service warranty.", imageUrl: "https://picsum.photos/seed/camera/900/700" }),
  base({ postType: 2, postTypeSlug: "service", publicId: "demo-0003", sellerId: "11", title: "Brand Identity Package for Small Businesses", businessName: "Studio North", price: "900", category: "Design", country: "Canada", city: "Toronto", summary: "Logo, colours, type and a one-page guide, delivered in two weeks with two rounds of changes.", imageUrl: "https://picsum.photos/seed/brand/900/700" }),
  base({ postType: 1, postTypeSlug: "product", publicId: "demo-0004", sellerId: "13", title: "Miracle Face Cream — cures all skin problems, 100% guaranteed", businessName: "Glow Supplies", price: "29", category: "Beauty", condition: "New", country: "UAE", city: "Dubai", summary: "Guaranteed results. Cures acne and scars.", imageUrl: "https://picsum.photos/seed/cream/900/700" }),
  base({ postType: 3, postTypeSlug: "offer", publicId: "demo-0005", sellerId: "14", title: "Weekend Sale: 30% off all running shoes", businessName: "Stride Store", price: null, category: "Sport", country: "USA", city: "Austin", summary: "Two days only, in store and online. Free returns within 30 days." }),
  base({ postType: 5, postTypeSlug: "request", publicId: "demo-0006", sellerId: "15", title: "Looking for a freelance photographer for a product shoot", businessName: "Oak & Pine", price: "500", category: "Photography", country: "UK", city: "Leeds", summary: "Ten products on a white background, edited files within a week." }),
];
for (const i of items) console.log(upsertListing(i), i.title);
