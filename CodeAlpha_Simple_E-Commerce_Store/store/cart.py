from decimal import Decimal

from .models import Product


class Cart:
    def __init__(self, request):
        self.session = request.session
        self.cart = self.session.setdefault("cart", {})

    def add(self, product, quantity=1):
        product_id = str(product.pk)
        current = int(self.cart.get(product_id, 0))
        new_quantity = current + quantity
        if new_quantity > product.stock:
            raise ValueError("There is not enough stock for that quantity.")
        self.cart[product_id] = new_quantity
        self.save()

    def remove(self, product):
        self.cart.pop(str(product.pk), None)
        self.save()

    def clear(self):
        self.session["cart"] = {}
        self.cart = self.session["cart"]
        self.save()

    def save(self):
        self.session.modified = True

    def __iter__(self):
        products = Product.objects.filter(pk__in=self.cart.keys())
        for product in products:
            quantity = int(self.cart[str(product.pk)])
            yield {
                "product": product,
                "quantity": quantity,
                "line_total": product.price * quantity,
            }

    @property
    def total(self):
        return sum(
            (item["line_total"] for item in self),
            start=Decimal("0.00"),
        )

    def __len__(self):
        return sum(int(quantity) for quantity in self.cart.values())
