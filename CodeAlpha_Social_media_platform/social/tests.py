from django.contrib.auth.models import User
from django.test import TestCase

from .models import Comment, Follow, Post, Profile


class SocialFeaturesTests(TestCase):
    def setUp(self):
        self.alice = User.objects.create_user(username="alice", password="safe-pass-123")
        self.bob = User.objects.create_user(username="bob", password="safe-pass-123")
        self.post = Post.objects.create(author=self.bob, content="Hello community")

    def test_user_creation_creates_profile(self):
        self.assertTrue(Profile.objects.filter(user=self.alice).exists())

    def test_public_pages_render(self):
        self.assertEqual(self.client.get("/").status_code, 200)
        self.assertEqual(self.client.get("/signup/").status_code, 200)
        self.assertEqual(self.client.get("/accounts/login/").status_code, 200)
        self.assertEqual(
            self.client.get(f"/profile/{self.alice.username}/").status_code, 200
        )

    def test_feed_search_and_following_filter(self):
        Post.objects.create(author=self.alice, content="A quiet morning")
        self.client.force_login(self.alice)

        search_response = self.client.get("/", {"q": "quiet"})
        searched_post_ids = set(search_response.context["posts"].values_list("id", flat=True))
        self.assertSetEqual(searched_post_ids, {Post.objects.get(author=self.alice).pk})

        self.post.likes.add(self.alice)
        popular_response = self.client.get("/", {"feed": "popular"})
        self.assertEqual(popular_response.context["posts"].first(), self.post)

        Follow.objects.create(follower=self.alice, following=self.bob)
        following_response = self.client.get("/", {"feed": "following"})
        followed_post_ids = set(following_response.context["posts"].values_list("id", flat=True))
        self.assertSetEqual(followed_post_ids, {self.post.pk, Post.objects.get(author=self.alice).pk})

        self.client.post(f"/users/{self.bob.username}/follow/")
        following_response = self.client.get("/", {"feed": "following"})
        self.assertNotIn(
            self.post.pk, following_response.context["posts"].values_list("id", flat=True)
        )

    def test_authenticated_user_can_post_like_comment_and_follow(self):
        self.client.force_login(self.alice)

        response = self.client.post("/posts/create/", {"content": "My first post"})
        self.assertEqual(response.status_code, 302)
        self.assertTrue(Post.objects.filter(author=self.alice, content="My first post").exists())

        self.client.post(f"/posts/{self.post.pk}/like/")
        self.assertTrue(self.post.likes.filter(pk=self.alice.pk).exists())

        self.client.post(
            f"/posts/{self.post.pk}/comment/", {"content": "Nice post!"}
        )
        self.assertTrue(
            Comment.objects.filter(post=self.post, author=self.alice, content="Nice post!").exists()
        )

        response = self.client.post(f"/users/{self.bob.username}/follow/")
        self.assertEqual(response.status_code, 302)
        self.assertTrue(Follow.objects.filter(follower=self.alice, following=self.bob).exists())

    def test_user_cannot_follow_themselves(self):
        self.client.force_login(self.alice)

        response = self.client.post(f"/users/{self.alice.username}/follow/")

        self.assertEqual(response.status_code, 302)
        self.assertFalse(
            Follow.objects.filter(follower=self.alice, following=self.alice).exists()
        )
