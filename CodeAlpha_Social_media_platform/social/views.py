from django.contrib import messages
from django.contrib.auth import login
from django.contrib.auth.decorators import login_required
from django.contrib.auth.models import User
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404, redirect, render
from django.utils.http import url_has_allowed_host_and_scheme
from django.views.decorators.http import require_POST

from .forms import CommentForm, PostForm, ProfileForm, SignUpForm
from .models import Follow, Post


def feed(request):
    feed_mode = request.GET.get("feed", "for-you")
    if feed_mode not in {"for-you", "following", "popular"}:
        feed_mode = "for-you"
    search_query = request.GET.get("q", "").strip()[:100]

    posts = Post.objects.select_related("author").prefetch_related(
        "likes", "comments__author"
    )
    if feed_mode == "following":
        if request.user.is_authenticated:
            followed_ids = Follow.objects.filter(follower=request.user).values_list(
                "following_id", flat=True
            )
            posts = posts.filter(
                Q(author_id__in=followed_ids) | Q(author=request.user)
            )
        else:
            posts = posts.none()
    elif feed_mode == "popular":
        posts = posts.annotate(like_count=Count("likes")).order_by(
            "-like_count", "-created_at"
        )

    if search_query:
        posts = posts.filter(
            Q(content__icontains=search_query)
            | Q(author__username__icontains=search_query)
        )

    followed_ids = (
        Follow.objects.filter(follower=request.user).values_list("following_id", flat=True)
        if request.user.is_authenticated
        else []
    )
    suggested_users = (
        User.objects.exclude(pk=request.user.pk) if request.user.is_authenticated else User.objects.all()
    )
    suggested_users = (
        suggested_users.exclude(pk__in=followed_ids)
        .annotate(post_count=Count("posts"))
        .filter(post_count__gt=0)
        .order_by("-post_count", "username")[:4]
    )
    popular_posts = (
        Post.objects.select_related("author")
        .annotate(like_count=Count("likes"))
        .order_by("-like_count", "-created_at")[:3]
    )

    return render(
        request,
        "social/feed.html",
        {
            "posts": posts,
            "post_form": PostForm(),
            "comment_form": CommentForm(),
            "feed_mode": feed_mode,
            "search_query": search_query,
            "suggested_users": suggested_users,
            "popular_posts": popular_posts,
        },
    )


def signup(request):
    if request.user.is_authenticated:
        return redirect("feed")
    form = SignUpForm(request.POST or None)
    if request.method == "POST" and form.is_valid():
        user = form.save()
        login(request, user)
        messages.success(request, "Welcome! Your account has been created.")
        return redirect("feed")
    return render(request, "social/signup.html", {"form": form})


@login_required
def edit_profile(request):
    form = ProfileForm(request.POST or None, instance=request.user.profile)
    if request.method == "POST" and form.is_valid():
        form.save()
        messages.success(request, "Your profile has been updated.")
        return redirect("profile", username=request.user.username)
    return render(request, "social/edit_profile.html", {"form": form})


def profile(request, username):
    viewed_user = get_object_or_404(User, username=username)
    posts = viewed_user.posts.select_related("author").prefetch_related(
        "likes", "comments__author"
    )
    is_following = (
        request.user.is_authenticated
        and Follow.objects.filter(follower=request.user, following=viewed_user).exists()
    )
    return render(
        request,
        "social/profile.html",
        {
            "profile_user": viewed_user,
            "posts": posts,
            "is_following": is_following,
            "follower_count": viewed_user.followers.count(),
            "following_count": viewed_user.following.count(),
            "comment_form": CommentForm(),
        },
    )


@login_required
@require_POST
def create_post(request):
    form = PostForm(request.POST)
    if form.is_valid():
        post = form.save(commit=False)
        post.author = request.user
        post.save()
        messages.success(request, "Your post has been shared.")
    else:
        messages.error(request, "Post text is required and must be 2,000 characters or fewer.")
    return redirect(request.META.get("HTTP_REFERER") or "feed")


@login_required
@require_POST
def toggle_like(request, post_id):
    post = get_object_or_404(Post, pk=post_id)
    if post.likes.filter(pk=request.user.pk).exists():
        post.likes.remove(request.user)
    else:
        post.likes.add(request.user)
    return redirect(request.META.get("HTTP_REFERER") or "feed")


@login_required
@require_POST
def add_comment(request, post_id):
    post = get_object_or_404(Post, pk=post_id)
    form = CommentForm(request.POST)
    if form.is_valid():
        comment = form.save(commit=False)
        comment.author = request.user
        comment.post = post
        comment.save()
    else:
        messages.error(request, "Comments must contain between 1 and 500 characters.")
    return redirect(request.META.get("HTTP_REFERER") or "feed")


@login_required
@require_POST
def toggle_follow(request, username):
    target = get_object_or_404(User, username=username)
    if target == request.user:
        messages.error(request, "You cannot follow yourself.")
    else:
        relationship, created = Follow.objects.get_or_create(
            follower=request.user, following=target
        )
        if not created:
            relationship.delete()
    next_url = request.POST.get("next", "")
    if next_url and url_has_allowed_host_and_scheme(
        next_url, allowed_hosts={request.get_host()}, require_https=request.is_secure()
    ):
        return redirect(next_url)
    return redirect("profile", username=target.username)
