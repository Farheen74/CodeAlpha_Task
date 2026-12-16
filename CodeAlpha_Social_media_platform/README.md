# CodeAlpha Social Media Platform

A mini social networking app built with Django, SQLite, HTML, CSS, and JavaScript. Users can register, create a profile, publish posts, comment, like posts, and follow other members.

## Features

- User registration, login, and logout
- User profiles with editable bios
- Community feed and individual profile timelines
- For-you, following, and popular feed filters
- Search posts by text or author
- Suggested people and popular community posts
- Create posts (up to 2,000 characters)
- Like and unlike posts
- Add comments (up to 500 characters)
- Share posts using the device share menu or copy-link fallback
- Follow and unfollow users
- Django admin for managing users and social data
- Responsive layout for desktop and mobile

## Requirements

- Python 3.10 or later
- Visual Studio Code

## Run locally on Windows

1. Open this folder in VS Code: **File → Open Folder…**
2. Open the integrated terminal: **Terminal → New Terminal**.
3. Create and activate a virtual environment:

   ```powershell
   py -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```

   If PowerShell blocks activation, use Command Prompt instead:

   ```bat
   .venv\Scripts\activate.bat
   ```

4. Install Django:

   ```powershell
   python -m pip install -r requirements.txt
   ```

5. Create the local SQLite database:

   ```powershell
   python manage.py migrate
   ```

6. (Optional) Create an admin account:

   ```powershell
   python manage.py createsuperuser
   ```

7. Start the development server:

   ```powershell
   python manage.py runserver
   ```

8. Visit **http://127.0.0.1:8000/**. Admin tools are at **http://127.0.0.1:8000/admin/**.

Stop the server with **Ctrl+C** in the terminal.

