package Yancy::Plugin::Editor;
our $VERSION = '1.089';
# ABSTRACT: Yancy content editor, admin, and management application

=head1 SYNOPSIS

    use Mojolicious::Lite;

    # The default editor at /yancy
    plugin 'Yancy::Plugin::Editor' => {
        model => $model,
        storage => Yancy::Storage->new(app->home->child('storage')),
    };

=head1 DESCRIPTION

This plugin contains the Yancy editor application which allows editing
the data in a L<Yancy::Model>.

=head1 CONFIGURATION

This plugin has the following configuration options.

=head2 model

The L<Yancy::Model> to use for this editor.

=head2 storage

The L<Yancy::Storage> to use for this editor.

=head2 route

A base route to add the editor to. This allows you to customize the URL
and add authentication or authorization. Defaults to C</yancy> with no
authentication.

This can be a string or a L<Mojolicious::Routes::Route> object.

=head2 return_to

The URL to use for the "Back to Application" link. Defaults to C</>.

=head2 title

The title of the page, shown in the title bar and the page header. Defaults to
C<Yancy>.

=head2 shortcuts

An ordered array of sidebar shortcuts, each with a C<label> and a root-relative,
same-site C<url>. Defaults to an empty array. URLs must not contain backslashes,
control characters, spaces, or malformed percent escapes.

    shortcuts => [
        { label => 'Blog Posts', url => '/yancy/database/blog_posts' },
        { label => 'New Blog Post', url => '/yancy/database/blog_posts/new' },
        { label => 'About', url => '/about' },
    ],

Use the editor's configured route when linking to an editor page. Add C</new>
after a schema name to open the form for a new item. Paths to non-editor
application pages open in the website preview.

=head1 SEE ALSO

L<Yancy::Guides::Schema>, L<Mojolicious::Plugin::Yancy>, L<Yancy>

=cut

use Mojo::Base 'Mojolicious::Plugin', -signatures;
use Scalar::Util qw( blessed );
use Mojo::JSON   qw( to_json decode_json );
use Mojo::File   qw( path );
use POSIX        qw( isfinite );
use Yancy::Util  qw( is_type );

sub register( $self, $app, $config ) {
    $config->{ title }        //= 'Yancy';
    $config->{ return_label } //= 'Back to Application';

    my $shortcuts = exists $config->{ shortcuts } ? $config->{ shortcuts } : [];
    die 'Editor shortcuts must be an array reference' unless ref $shortcuts eq 'ARRAY';
    for my $shortcut ( @$shortcuts ) {
        die 'Each editor shortcut must be a hash reference' unless ref $shortcut eq 'HASH';
        die 'Each editor shortcut must have a non-empty label'
            if !defined $shortcut->{ label } || ref $shortcut->{ label } || !length $shortcut->{ label };
        my $url = $shortcut->{ url };
        die 'Each editor shortcut must have a valid root-relative URL'
            if !defined $url || ref $url || $url !~ m{\A/(?!/)}
            || $url =~ /[\\\p{Cc}\x20]/ || $url =~ /%(?![0-9a-fA-F]{2})/;
    }
    my $shortcuts_json = to_json( $shortcuts );

    my $model   = $config->{ model };
    my $storage = $config->{ storage };

    my $route =
        blessed $config->{ route }
        ? $config->{ route }
        : $app->routes->any( $config->{ route } // '/yancy' );
    $route->to(
        return_to => $config->{ return_to } // '/',
        namespace => 'Yancy::Controller',
    );

    push @{ $app->renderer->paths },
        path( __FILE__ )->dirname->sibling( 'Editor', 'templates' );
    push @{ $app->static->paths },
        path( __FILE__ )->dirname->sibling( 'Editor', 'dist' );
    push $app->routes->namespaces->@*, 'Yancy::Controller';

    $route->get(
        '/api-preview/:page_id' => {
            hidden => 1,
            model  => $model,
            format => 'json',
        },
        sub ( $c ) {
            my $result = eval { $self->_preview_result( $c ) };
            if ( my $error = $@ ) {
                $c->app->log->error( "Editor preview failed: $error" );
                return $c->render( status => 500, json => { error => 'Unable to load preview items' } );
            }
            return $c->render( status => 404, json => { error => 'Page not found' } ) unless $result;
            return $c->render( json => $result );
        }
    );

    # Routes to edit things in the model
    $route->get(
        '/api' => {
            hidden => 1,
            format => 'json'
        },
        sub( $c ) {
            $c->render( json => $model->json_schema );
        }
    );
    $route->get(
        '/api/:schema' => {
            hidden     => 1,
            controller => 'model',
            action     => 'list',
            model      => $model,
            format     => 'json'
        }
    );
    $route->post(
        '/api/:schema' => {
            hidden     => 1,
            controller => 'model',
            action     => 'set',
            model      => $model,
            format     => 'json'
        }
    );
    $route->get(
        '/api/:schema/*id' => {
            hidden     => 1,
            controller => 'model',
            action     => 'get',
            model      => $model,
            format     => 'json'
        }
    );
    $route->any(
        [ 'POST', 'PUT' ] => '/api/:schema/*id' => {
            hidden     => 1,
            controller => 'model',
            action     => 'set',
            model      => $model,
            format     => 'json'
        }
    );
    $route->any(
        [ 'DELETE' ] => '/api/:schema/*id' => {
            hidden     => 1,
            controller => 'model',
            action     => 'delete',
            model      => $model,
            format     => 'json'
        }
    );

    # Routes to edit things in the storage
    $route->get( '/storage/*id', { hidden => 1, storage => $storage } )
        ->to( 'storage#get' );
    $route->get( '/storage', { hidden => 1, storage => $storage } )
        ->to( 'storage#list' );
    $route->put( '/storage/*id', { hidden => 1, storage => $storage } )
        ->to( 'storage#put' );
    $route->post(
        '/storage/*prefix',
        {
            hidden  => 1,
            storage => $storage,
            prefix  => ''
        }
    )->to( 'storage#post' );
    $route->any(
        [ 'DELETE' ] => '/storage/*id',
        {
            hidden  => 1,
            storage => $storage
        }
    )->to( 'storage#delete' );

    # Route(s) to view the editor
    my $base = $route->render( {} );
    $route->get(
        '/*rest',
        {
            rest           => '',
            hidden         => 1,
            base           => $base,
            shortcuts_json => $shortcuts_json,
            template       => 'yancy/editor'
        },
        sub( $c ) {
            if ( !$c->stash( 'rest' ) && !$c->req->url->path->trailing_slash ) {
                $c->res->code( 308 );
                return $c->redirect_to( $c->req->url->path->trailing_slash( 1 ) );
            }
            $c->render();
        }
    );

    return;
}

# Load the first 10 items for a page with placeholders in its pattern.
sub _preview_result ( $self, $c ) {
    my $model = $c->stash( 'model' );
    my $pages = $model->schema( 'pages' ) or die 'Pages schema not found';
    my $page = $pages->list( { page_id => $c->stash( 'page_id' ) }, { limit => 1 } )->{ items }[ 0 ];
    return undef unless $page;

    my $params = decode_json( $page->{ params } // '{}' );
    die 'Invalid page parameters' unless ref $params eq 'HASH';
    my $name = $page->{ schema } || $params->{ schema };
    die 'Invalid page schema' if !defined $name || ref $name || !length $name;
    my $schema = $model->schema( $name ) or die 'Page schema not found';
    my $filter = exists $params->{ filter } ? $params->{ filter } : {};
    die 'Invalid page filter' unless ref $filter eq 'HASH' || ref $filter eq 'ARRAY';

    my $json_schema = $schema->json_schema;
    my $properties = $json_schema->{ properties };
    my @columns = ref $json_schema->{ 'x-list-columns' } eq 'ARRAY'
        ? $json_schema->{ 'x-list-columns' }->@*
        : sort {
            ( defined $properties->{ $a }{ 'x-order' } ? 0 : 1 ) <=> ( defined $properties->{ $b }{ 'x-order' } ? 0 : 1 )
                || ( $properties->{ $a }{ 'x-order' } // 0 ) <=> ( $properties->{ $b }{ 'x-order' } // 0 )
                || $a cmp $b
        } grep { ref $properties->{ $_ } eq 'HASH' } keys %$properties;
    @columns = grep { defined $_ && !ref $_ && ref $properties->{ $_ } eq 'HASH' } @columns;
    my $label_field = $columns[ 0 ];
    if ( !defined $label_field || ref $label_field || ref $properties->{ $label_field } ne 'HASH'
        || ( $properties->{ $label_field }{ format } // '' ) eq 'password' ) {
        $label_field = undef;
    }
    my %seen;
    my @fields = grep { !$seen{ $_ }++ } ( ( $page->{ pattern } // '' ) =~ /:(\w+)/g );
    my @usable;
    for my $field ( @fields ) {
        my $prop = $properties->{ $field };
        die 'Invalid preview field' unless ref $prop eq 'HASH' && ( $prop->{ format } // '' ) ne 'password';
        my $type = $prop->{ type } // 'string';
        die 'Unsupported preview field type' unless is_type( $type, 'string' )
            || is_type( $type, 'number' ) || is_type( $type, 'integer' ) || is_type( $type, 'boolean' );
        push @usable, { $field => { '!=' => undef } };
        push @usable, { $field => { '!=' => '' } } if is_type( $type, 'string' );
    }
    $filter = { -and => [ $filter, @usable ] } if @usable;
    if ( defined( my $encoded = $c->param( 'values' ) ) ) {
        my $values = decode_json( $encoded );
        die 'Invalid preview values' unless ref $values eq 'HASH' && keys( %$values ) == @fields;
        my @exact;
        for my $field ( @fields ) {
            die 'Invalid preview value' if !exists $values->{ $field } || !defined $values->{ $field }
                || ref $values->{ $field } || ( $properties->{ $field }{ format } // '' ) eq 'password';
            my $type = $properties->{ $field }{ type } // 'string';
            my $value = $values->{ $field };
            if ( is_type( $type, 'boolean' ) ) {
                die 'Invalid boolean preview value' unless $value =~ /\A(?:true|false|0|1)\z/i;
                push @exact, { ( lc( $value ) eq 'true' || $value eq '1' ? '-bool' : '-not_bool' ) => $field };
            }
            elsif ( is_type( $type, 'string' ) || is_type( $type, 'number' ) || is_type( $type, 'integer' ) ) {
                push @exact, { $field => $value };
            }
            else {
                die 'Unsupported preview value type';
            }
        }
        $filter = { -and => [ $filter, @exact ] };
    }
    my $search = $c->param( 'search' ) // '';
    if ( length $search ) {
        my @conditions;
        for my $field ( defined $label_field ? ( $label_field ) : () ) {
            my $prop = $properties->{ $field };
            next if ( $prop->{ format } // '' ) eq 'password';
            my $type = $prop->{ type } // 'string';
            if ( is_type( $type, 'string' ) ) {
                push @conditions, { $field => { -like => "%$search%" } };
            }
            elsif ( is_type( $type, 'boolean' ) && $search =~ /\A(?:true|false|0|1)\z/i ) {
                push @conditions, { ( lc( $search ) eq 'true' || $search eq '1' ? '-bool' : '-not_bool' ) => $field };
            }
            elsif ( ( is_type( $type, 'number' ) || is_type( $type, 'integer' ) )
                && $search =~ /\A[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\z/ ) {
                my $number = 0 + $search;
                next unless isfinite( $number );
                next if is_type( $type, 'integer' ) && $number != int( $number );
                push @conditions, { $field => $number };
            }
        }
        return { items => [], total => 0, label_field => $label_field } unless @conditions;
        $filter = { -and => [ $filter, { -or => \@conditions } ] };
    }
    my $result = $schema->list( $filter, { limit => 10 } );
    $result->{ label_field } = $label_field;
    $result->{ items } = [ map {
        my $item = $_;
        +{ map { $_ => $item->{ $_ } }
            grep { !$properties->{ $_ } || ( $properties->{ $_ }{ format } // '' ) ne 'password' }
            keys %$item }
    } @{ $result->{ items } } ];
    return $result;
}

1;
