from django.core.management.base import BaseCommand

from store.models import Product


SAMPLE_PRODUCTS = [
    {
        "name": "Everyday Backpack",
        "slug": "everyday-backpack",
        "description": "A lightweight everyday backpack with a roomy main compartment and padded straps.",
        "price": "49.99",
        "stock": 18,
    },
    {
        "name": "Classic Ceramic Mug",
        "slug": "classic-ceramic-mug",
        "description": "A durable 350 ml ceramic mug for your morning coffee or tea.",
        "price": "14.50",
        "stock": 35,
    },
    {
        "name": "Wireless Headphones",
        "slug": "wireless-headphones",
        "description": "Comfortable over-ear headphones with wireless connectivity and clear sound.",
        "price": "89.00",
        "stock": 12,
    },
    {
        "name": "Desk Plant",
        "slug": "desk-plant",
        "description": "A cheerful, easy-care small plant to brighten up your workspace.",
        "price": "22.00",
        "stock": 20,
    },
]


class Command(BaseCommand):
    help = "Create or update a small set of sample products."

    def handle(self, *args, **options):
        for item in SAMPLE_PRODUCTS:
            Product.objects.update_or_create(slug=item["slug"], defaults=item)
        self.stdout.write(self.style.SUCCESS("Sample products are ready."))
