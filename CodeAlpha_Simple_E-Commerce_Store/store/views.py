from django.contrib import messages
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import UserCreationForm
from django.db import transaction
from django.shortcuts import get_object_or_404, redirect, render

from .cart import Cart
from .forms import CheckoutForm
from .models import Order, OrderItem, Product


def home(request):
    products = Product.objects.all()
    return render(request, "store/home.html", {"products": products})


def product_detail(request, slug):
    product = get_object_or_404(Product, slug=slug)
    return render(request, "store/product_detail.html", {"product": product})


def cart_detail(request):
    cart = Cart(request)
    return render(request, "store/cart.html", {"cart": cart})


def cart_add(request, product_id):
    if request.method != "POST":
        return redirect("home")
    product = get_object_or_404(Product, pk=product_id)
    quantity = request.POST.get("quantity", "1")
    try:
        quantity = int(quantity)
        if quantity < 1:
            raise ValueError
        Cart(request).add(product, quantity)
    except ValueError as exc:
        messages.error(request, str(exc) or "Enter a valid quantity.")
        return redirect(product.get_absolute_url())
    messages.success(request, f"{product.name} added to your cart.")
    return redirect("cart")


def cart_remove(request, product_id):
    if request.method == "POST":
        product = get_object_or_404(Product, pk=product_id)
        Cart(request).remove(product)
        messages.info(request, f"{product.name} removed from your cart.")
    return redirect("cart")


def signup(request):
    if request.user.is_authenticated:
        return redirect("home")
    form = UserCreationForm(request.POST or None)
    if request.method == "POST" and form.is_valid():
        user = form.save()
        login(request, user)
        messages.success(request, "Your account is ready.")
        return redirect("home")
    return render(request, "registration/signup.html", {"form": form})


@login_required
def checkout(request):
    cart = Cart(request)
    cart_items = list(cart)
    if not cart_items:
        messages.info(request, "Your cart is empty.")
        return redirect("home")

    form = CheckoutForm(request.POST or None, user=request.user)
    if request.method == "POST" and form.is_valid():
        try:
            with transaction.atomic():
                order = Order.objects.create(
                    user=request.user,
                    full_name=form.cleaned_data["full_name"],
                    email=form.cleaned_data["email"],
                    shipping_address=form.cleaned_data["shipping_address"],
                )
                for item in cart_items:
                    product = Product.objects.select_for_update().get(
                        pk=item["product"].pk
                    )
                    if product.stock < item["quantity"]:
                        raise ValueError(
                            f"Sorry, only {product.stock} of {product.name} "
                            "are currently available."
                        )
                    OrderItem.objects.create(
                        order=order,
                        product=product,
                        product_name=product.name,
                        unit_price=product.price,
                        quantity=item["quantity"],
                    )
                    product.stock -= item["quantity"]
                    product.save(update_fields=["stock"])
        except ValueError as exc:
            messages.error(request, str(exc))
            return redirect("cart")

        cart.clear()
        messages.success(request, "Your order has been placed.")
        return redirect("order_detail", order_id=order.pk)

    return render(
        request,
        "store/checkout.html",
        {"form": form, "cart_items": cart_items, "total": cart.total},
    )


@login_required
def order_history(request):
    orders = Order.objects.filter(user=request.user).prefetch_related("items")
    return render(request, "store/order_history.html", {"orders": orders})


@login_required
def order_detail(request, order_id):
    order = get_object_or_404(
        Order.objects.prefetch_related("items"),
        pk=order_id,
        user=request.user,
    )
    return render(request, "store/order_detail.html", {"order": order})
