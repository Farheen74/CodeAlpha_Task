from decimal import Decimal

from django.contrib.auth.models import User
from django.test import TestCase
from django.urls import reverse

from .models import Order, Product


class StoreFlowTests(TestCase):
    def setUp(self):
        self.product = Product.objects.create(
            name="Test mug",
            slug="test-mug",
            description="A test product.",
            price="12.50",
            stock=5,
        )

    def test_product_detail_displays_product(self):
        response = self.client.get(
            reverse("product_detail", kwargs={"slug": self.product.slug})
        )
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Test mug")

    def test_signup_creates_and_logs_in_user(self):
        response = self.client.post(
            reverse("signup"),
            {
                "username": "shopper",
                "password1": "Strong-test-password-2026",
                "password2": "Strong-test-password-2026",
            },
        )
        self.assertRedirects(response, reverse("home"))
        self.assertTrue(User.objects.filter(username="shopper").exists())
        self.assertTrue(response.wsgi_request.user.is_authenticated)

    def test_checkout_creates_order_and_decrements_stock(self):
        self.client.post(
            reverse("cart_add", kwargs={"product_id": self.product.pk}),
            {"quantity": "2"},
        )
        self.client.force_login(User.objects.create_user(username="shopper"))

        response = self.client.post(
            reverse("checkout"),
            {
                "full_name": "Test Shopper",
                "email": "shopper@example.com",
                "shipping_address": "123 Test Street",
            },
        )

        self.assertEqual(response.status_code, 302)
        order = Order.objects.get(user__username="shopper")
        self.assertEqual(order.items.get().quantity, 2)
        self.assertEqual(order.total, Decimal("25.00"))
        self.product.refresh_from_db()
        self.assertEqual(self.product.stock, 3)
        self.assertEqual(self.client.session.get("cart"), {})

    def test_checkout_rejects_cart_quantity_when_stock_has_changed(self):
        self.client.post(
            reverse("cart_add", kwargs={"product_id": self.product.pk}),
            {"quantity": "4"},
        )
        self.product.stock = 2
        self.product.save(update_fields=["stock"])
        self.client.force_login(User.objects.create_user(username="shopper"))

        response = self.client.post(
            reverse("checkout"),
            {
                "full_name": "Test Shopper",
                "email": "shopper@example.com",
                "shipping_address": "123 Test Street",
            },
        )

        self.assertRedirects(response, reverse("cart"))
        self.assertFalse(Order.objects.exists())
        self.product.refresh_from_db()
        self.assertEqual(self.product.stock, 2)
