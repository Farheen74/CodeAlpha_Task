# CodeAlpha Simple E-commerce Store

A basic responsive e-commerce demo built with HTML, CSS, JavaScript, Django, and SQLite. It includes a product catalog and detail pages, a session-based shopping cart, registration/login, checkout, inventory updates, and order history. No payment details are collected.

## Requirements

- Python 3.10 or later
- pip
- Visual Studio Code (recommended)

## Run in VS Code (Windows)

1. Open this folder in VS Code: **File → Open Folder**.
2. Open **Terminal → New Terminal** and create a virtual environment:

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   ```

   If PowerShell blocks activation, use the VS Code Command Prompt terminal and run:

   ```cmd
   .venv\Scripts\activate.bat
   ```

3. Install dependencies:

   ```powershell
   python -m pip install --upgrade pip
   pip install -r requirements.txt
   ```

4. Create the database tables and sample catalog:

   ```powershell
   python manage.py migrate
   python manage.py seed_products
   ```

5. (Optional) Create an admin account to manage products and orders:

   ```powershell
   python manage.py createsuperuser
   ```

6. Start the development server:

   ```powershell
   python manage.py runserver
   ```

7. Open <http://127.0.0.1:8000/>. The admin site is at <http://127.0.0.1:8000/admin/>.

## Main features

- Responsive product catalog, sample items, and product detail pages.
- Session-based cart with stock checks and remove-item action.
- Account signup, login, and logout using Django authentication.
- Authenticated checkout that saves orders and line items and decrements stock.
- Private order history and order detail pages.
- Django admin interface for product and order management.

## Upload the project to GitHub

Create an empty repository on GitHub named `CodeAlpha_Simple_E-commerce_Store` (do not add a README or license there), then run these commands from this project folder. Replace the URL with your own repository URL:

```powershell
git init
git add .
git commit -m "Build CodeAlpha Simple E-commerce Store"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/CodeAlpha_Simple_E-commerce_Store.git
git push -u origin main
```

The local SQLite database, virtual environment, and Python cache files are excluded from Git. The default development secret key is only for local learning; configure a private `DJANGO_SECRET_KEY` and turn `DJANGO_DEBUG` off before deploying publicly.
